# Abonnements par mobile money en Afrique (FedaPay) — conception

Date : 2026-12-12. Statut : approuvé le 2026-12-12.

## Intention

L'entreprise n'est pas encore immatriculée, donc pas de compte Stripe : la facturation Stripe (PR #36, plans STARTER et PRO en CAD) existe mais reste éteinte. On veut quand même vendre dès maintenant sur le marché africain, où l'on paie par mobile money. FedaPay encaisse en francs CFA (XOF) via MTN, Moov, etc.

- Un visiteur en Afrique (pays couvert par FedaPay, sans VPN) voit la grille de prix en dollars US et paie l'équivalent en francs CFA par mobile money.
- Un visiteur ailleurs (Québec, Amérique du Nord, Europe…) ne voit aucun prix tant que la facturation n'y est pas active.
- Pas de prélèvement automatique en mobile money : l'abonnement est prépayé. La personne paie un mois (ou un an), reçoit des rappels avant l'échéance et paie à nouveau pour continuer.
- Dans ses paramètres, la personne voit son plan, l'état de son abonnement, la date d'échéance, et peut renouveler ou se réabonner.

## Objectifs

1. Détection du pays et des VPN avec ipinfo, côté API.
2. Grille publique visible seulement pour les visiteurs éligibles ; masquée sinon.
3. Paiement FedaPay d'un plan STARTER ou PRO, mensuel ou annuel, en XOF.
4. Abonnement prépayé : chaque paiement prolonge la période ; rappels ; délai de grâce ; retour au plan gratuit.
5. Section « Abonnement » des paramètres : plan, état, échéance, historique des paiements, bouton Renouveler / Se réabonner.

## Non-objectifs

- Activer Stripe ou afficher les prix au Québec (viendra quand l'entreprise existera ; l'architecture le prévoit).
- Prélèvement automatique, prorata, remboursements en ligne (les remboursements se font à la main dans le tableau de bord FedaPay).
- Taxes africaines (TVA) : hors périmètre tant qu'aucune obligation n'est confirmée.
- Plan ENTERPRISE : reste sur devis via le formulaire de contact.
- Devises autres que XOF (GNF en Guinée, etc.).

## Anti-objectifs (échec même si « ça marche »)

- Un visiteur hors Afrique peut payer en contournant l'affichage (le contrôle doit être côté API, au paiement).
- Le plan est accordé avant que FedaPay ait confirmé le paiement, ou deux fois pour un même paiement.
- Les prix apparaissent dans le HTML pré-généré (visible au Québec dans la source ou sans JavaScript).
- Un abonné reçoit plusieurs fois le même rappel, ou perd son accès sans avoir été prévenu.
- Le prix en francs CFA change d'un jour à l'autre.

## Contraintes

- **Compte FedaPay** : vérifier qu'un compte en mode réel (« live ») est possible sans entreprise immatriculée. Bloquant pour la mise en production, pas pour le développement (mode sandbox).
- **ipinfo** : l'entreprise l'utilise déjà. La détection VPN/proxy (données « privacy ») dépend du forfait ipinfo ; le jeton (`IPINFO_TOKEN`) reste côté API, jamais dans le navigateur.
- **Adresse IP du client** : l'API n'a pas `trust proxy`. Le nginx du webapp transmet `X-Real-IP` / `X-Forwarded-For`. Il faut lire l'IP réelle de façon fiable dans l'environnement Kapapra (à vérifier en production) et ne pas faire confiance à un en-tête que le client peut forger quand l'API est exposée directement.
- **Site public pré-généré** (`scripts/prerender.mjs`) et SSR-safe : la grille ne peut dépendre du pays qu'après un appel côté navigateur.
- Sign-ups dans un tenant partagé : l'abonnement reste porté par l'utilisateur (`users.plan`), comme pour Stripe. Le plan effectif reste max(plan utilisateur, plan tenant) — `PlanQuotaService` ne change pas.
- Conventions du projet : module NestJS `billing`, `PrismaService`, `@Auditable` sur les mutations, `EventStoreService` pour les événements, UI en français et anglais (catalogues i18n), Tailwind, responsive obligatoire, KeenIcon/Lucide (pas d'emoji).
- Les clés FedaPay (`FEDAPAY_SECRET_KEY`, secret de webhook) ne sont jamais exposées au navigateur. Sans clé FedaPay, la fonctionnalité est éteinte (comme Stripe aujourd'hui).

## Approches envisagées

1. **Deux moyens de paiement dans le module `billing` existant** (retenue). Stripe et FedaPay mettent à jour les mêmes champs utilisateur (plan, statut, échéance) plus un champ « fournisseur ». Une table garde l'historique des paiements. Les quotas, l'écran de compte et les rappels lisent une seule source. Le jour où Stripe s'active pour le Québec, il se branche sans refonte.
2. **Module FedaPay séparé avec sa propre table d'abonnements.** Plus isolé, mais quotas, écran de compte et rappels devraient lire deux sources : duplication.
3. **Liens de paiement FedaPay et activation manuelle par un admin.** Presque pas de code, mais dépend d'une personne ; bon pour un test de quelques semaines seulement.

Choix de l'utilisateur : approche 1.

## Conception

### 1. Éligibilité régionale (ipinfo)

- `GET /api/v1/billing/region` (public, throttlé) renvoie `{ eligible, country, currency, offers }` où `offers` liste, pour STARTER et PRO en mensuel et annuel, le prix affiché en USD et le montant facturé en XOF.
- Éligible si : FedaPay est configuré, le pays de l'IP est dans `FEDAPAY_COUNTRIES` (défaut : `BJ,CI,TG,SN,NE` — pays XOF couverts par FedaPay, à confirmer dans le tableau de bord), et ipinfo ne signale ni VPN, ni proxy, ni Tor, ni hébergeur.
- Résultat ipinfo mis en cache par IP (Redis via le cache existant, 24 h) pour limiter les appels. Si ipinfo est injoignable ou sans jeton : non éligible (prudence).
- Le même contrôle est refait au moment de créer un paiement (`POST /billing/fedapay/checkout`) ; le pays détecté est enregistré sur le paiement.

### 2. Prix

- Prix affichés en USD par plan (19 $ et 49 $ par mois ; annuel = 10 mois, comme la grille actuelle). Montants XOF fixes par plan et période, en configuration (`FEDAPAY_PRICE_STARTER_MONTHLY`, etc., en XOF entiers), arrondis. Pas de taux en direct. Montants validés (≈ 590 FCFA pour 1 $ US) : Apprenant 11 500 FCFA/mois, 115 000 FCFA/an ; Professionnel 29 000 FCFA/mois, 290 000 FCFA/an.
- Une offre sans montant XOF configuré n'est pas proposée.
- La grille actuelle (CAD) reste la source pour les autres usages ; on y ajoute les montants USD (`usdMonthlyCents`) pour l'affichage africain. L'affichage africain montre « 19 $ US / mois » et « payé 11 500 FCFA par mobile money ».

### 3. Site public

- Par défaut (HTML pré-généré et visiteurs non éligibles) : la section Tarifs n'est pas rendue, et les liens « Tarifs » de la barre de navigation et du pied de page sont masqués.
- Au chargement, le navigateur appelle `/billing/region` ; si `eligible`, la section Tarifs apparaît avec les cartes Gratuit, Apprenant, Professionnel (prix USD + montant FCFA) et Équipe (sur devis), et les liens « Tarifs » réapparaissent.
- Les boutons d'achat mènent à l'inscription (visiteur) ou à la section Abonnement des paramètres (connecté), comme aujourd'hui.

### 4. Paiement FedaPay

- `POST /api/v1/billing/fedapay/checkout` `{ plan, period }` (authentifié, `@Auditable`) : contrôle d'éligibilité, création d'une transaction FedaPay en XOF (description, client = email/nom, `callback_url` vers `/settings?checkout=…#billing`), création d'un enregistrement `Payment` en `pending`, renvoi de l'URL de paiement FedaPay. La page FedaPay laisse choisir l'opérateur.
- `POST /api/v1/billing/fedapay/webhook` (public, sans throttle) : vérifie la signature ; pour `transaction.approved`, relit la transaction via l'API FedaPay (montant, devise, statut) avant d'agir ; applique le paiement une seule fois (idempotence par identifiant de transaction) ; `transaction.declined` / `canceled` marquent le paiement en échec.
- Au retour sur `/settings`, la section affiche « paiement en cours de confirmation » tant que le webhook n'est pas passé, puis le nouvel état.

### 5. Modèle de données

- `User` : ajout de `billingProvider` (`stripe` | `fedapay`, null si aucun). Les champs existants `plan`, `subscriptionStatus`, `currentPeriodEnd` servent aux deux fournisseurs.
- Nouvelle table `Payment` (`payments`) : utilisateur, fournisseur, référence de transaction (unique), plan, période, montant, devise, statut (`pending`, `approved`, `declined`, `canceled`), début et fin de la période couverte, pays détecté, dates. Index sur `userId`, `status`.
- Suivi des rappels envoyés (par période d'abonnement et par étape) pour ne jamais envoyer deux fois le même.

### 6. Règles de l'abonnement prépayé

- Paiement approuvé, même plan : la période démarre à `max(maintenant, currentPeriodEnd)` et dure 1 mois ou 12 mois. Renouveler en avance ne fait donc rien perdre.
- Paiement approuvé, plan supérieur (STARTER → PRO) pendant une période active : le nouveau plan démarre immédiatement pour une période complète ; le temps restant de l'ancien plan est perdu, et l'interface l'annonce avant le paiement. Passer à un plan inférieur n'est possible qu'après expiration. *(choix du concepteur : pas de prorata pour rester simple)*
- Statuts (`subscriptionStatus`) : `active` jusqu'à l'échéance ; `past_due` pendant le délai de grâce (3 jours, plan conservé) ; puis `expired` et `plan = null` (retour au plan du tenant, gratuit).
- Un abonnement Stripe actif bloque un paiement FedaPay et inversement.

### 7. Rappels et expiration

- Tâche quotidienne (BullMQ, file existante, tâche répétée) :
  - J-7 et J-1 : rappel « votre abonnement se termine le … » avec lien Renouveler.
  - J0 : passage en `past_due`, rappel « votre abonnement a expiré, 3 jours pour renouveler ».
  - J+3 : passage en `expired`, `plan = null`, message « retour au plan gratuit ».
- Chaque rappel : email (nouveau gabarit dans `MailModule`, FR/EN selon la langue de l'utilisateur, respecte les préférences de notification) et notification dans l'application (via un événement `billing.*` de l'`EventStoreService`, consommé par le notifier).
- Tâche idempotente (rejouable sans doublon).

### 8. Section « Abonnement » des paramètres

- Affiche : plan actuel, badge d'état (Actif, Expire bientôt à J-7, Délai de grâce, Expiré), échéance (« Actif jusqu'au 12 janvier 2027 »), moyen de paiement (Mobile money).
- Actions : « Renouveler » (actif ou délai de grâce), « Se réabonner » (expiré ou jamais abonné) avec choix plan/période et montant FCFA ; « Passer au plan Professionnel » avec l'avertissement sur le temps perdu.
- Historique des paiements : date, plan, période, montant FCFA, statut.
- Si l'utilisateur n'est pas éligible et que Stripe est éteint : message actuel « la facturation n'est pas encore disponible ».
- Le comportement Stripe existant reste intact quand Stripe est configuré.

### 9. Configuration

`IPINFO_TOKEN`, `FEDAPAY_SECRET_KEY`, `FEDAPAY_WEBHOOK_SECRET`, `FEDAPAY_ENV` (`sandbox` | `live`), `FEDAPAY_COUNTRIES`, `FEDAPAY_PRICE_{STARTER,PRO}_{MONTHLY,ANNUAL}` (XOF). Ajoutées à `.env.example` et documentées dans `docs/facturation-fedapay.md` (mise en place du compte, webhook, test en sandbox).

### 10. Tests

- Règles pures testées à l'unité (comme `billing-config`) : éligibilité (pays, VPN, ipinfo en panne), calcul de période (avance, retard, changement de plan), transitions de statut, étapes de rappel.
- Service : webhook (signature, relecture, idempotence, montant incohérent refusé), checkout refusé hors éligibilité ou avec Stripe actif.
- Front : typecheck, build et prerender (le HTML pré-généré ne contient aucun prix), vérification Playwright de la section paramètres et de la grille avec `/billing/region` simulé.

## Laissé au constructeur

- Client HTTP FedaPay (SDK officiel `fedapay` npm ou appels REST) et format exact de la signature du webhook, selon la documentation à jour.
- Champs ipinfo exacts pour VPN/proxy selon le forfait de l'entreprise.
- Mécanisme exact de suivi des rappels (champ sur l'utilisateur ou table).
- Mise en forme précise de la section paramètres, dans le design system existant (cartes, badges, tableaux).
