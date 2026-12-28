# Facturation Mobile Money (FedaPay, XOF)

En Afrique de l'Ouest, les plans individuels **Apprenant** (`STARTER`) et **Professionnel** (`PRO`) se paient par Mobile Money via FedaPay. Les prix sont affichés en dollars US ; le client paie l'équivalent en francs CFA (XOF). Le plan **Équipe** reste sur devis.

L'abonnement est **prépayé** : chaque paiement achète une période (1 mois ou 12 mois). Il n'y a aucun prélèvement automatique. L'utilisateur reçoit des rappels avant l'échéance et paie de nouveau depuis ses paramètres.

Tant que `FEDAPAY_SECRET_KEY` est vide, ce mode est éteint : l'API démarre normalement, la grille de prix n'apparaît pas sur le site et les paramètres n'affichent aucun bouton de paiement mobile.

## Qui voit les prix

La grille de prix du site public et le lien « Tarifs » n'apparaissent qu'aux visiteurs **éligibles** :

- pays détecté par ipinfo dans `FEDAPAY_COUNTRIES` (par défaut `BJ,CI,TG,SN,NE`) ;
- connexion non anonyme : ni VPN, ni proxy, ni Tor, ni relais, ni hébergeur.

Ailleurs (Québec compris), aucun prix n'est affiché. Le HTML pré-généré ne contient jamais de prix : la grille apparaît après la réponse de `GET /api/v1/billing/region`.

Le premier paiement est refusé côté serveur (403) si le visiteur n'est pas éligible à ce moment, quel que soit l'affichage. Un abonné existant (actif, en délai de grâce ou expiré) peut en revanche renouveler depuis n'importe où : un voyage, un VPN ou une panne d'ipinfo ne lui retirent jamais le bouton « Renouveler ».

## Lien de test (aperçu)

Pour tester depuis un pays non éligible (le Canada, par exemple) sans montrer les prix aux autres visiteurs :

1. Générer une clé d'au moins 16 caractères (`openssl rand -hex 16`) et la mettre dans `FEDAPAY_PREVIEW_KEY` sur le service API, puis redéployer.
2. Partager le lien `https://simex-pro.com/?apercu=<clé>` avec les testeurs.

Le navigateur garde la clé (elle disparaît de la barre d'adresse) : le testeur voit la grille de prix, peut créer son compte et payer depuis les paramètres. Le serveur ne lève la règle de région que si la clé est exacte. Pour couper l'accès, changer ou vider la variable. `?apercu=` (vide) efface la clé d'un navigateur.

En mode `live`, les paiements faits avec ce lien sont réels.

## ipinfo

- Créer un compte sur ipinfo.io et copier le jeton dans `IPINFO_TOKEN`.
- **La détection VPN exige un plan ipinfo avec « Privacy Detection ».** Sans ces données, l'API journalise une fois `ipinfo returned no privacy data` et considère la connexion comme non anonyme : un visiteur passant par un VPN situé dans un pays éligible verrait alors les prix.
- Les réponses sont mises en cache 24 h par adresse IP dans Redis. Une erreur ipinfo rend le visiteur non éligible (pas de prix) et n'est pas mise en cache.
- L'adresse du visiteur est l'entrée publique la plus à droite de `X-Forwarded-For` (celle ajoutée par nos proxys) : les entrées de gauche viennent du client et peuvent être falsifiées. Les limites de débit de l'API (`ThrottlerGuard`) comptent aussi par visiteur avec cette adresse, et non par conteneur nginx.

## Mise en place dans FedaPay

1. **Compte et KYC.** Créer le compte marchand sur fedapay.com. Vérifier que la validation KYC du compte live est acceptée avant d'ouvrir les paiements réels : sans entreprise enregistrée, FedaPay peut limiter ou refuser le compte live.
2. **Clés.** Le bac à sable (`FEDAPAY_ENV=sandbox`) utilise les clés de test et l'API `sandbox-api.fedapay.com`. En production, passer `FEDAPAY_ENV=live` avec la clé secrète live.
3. **Webhook.** Dans le tableau de bord FedaPay, ajouter le point de terminaison `https://simex-pro.com/api/v1/billing/fedapay/webhook` avec ces événements :
   - `transaction.approved`
   - `transaction.declined`
   - `transaction.canceled`

   Copier le secret de signature dans `FEDAPAY_WEBHOOK_SECRET`.
4. **Variables d'environnement** de l'API sur Kapapra : celles de la section FedaPay de `.env.example` (`FEDAPAY_*`, `IPINFO_TOKEN`).
5. **Migration.** Le redéploiement de l'API doit appliquer la migration `20261212000000_fedapay_billing` (`prisma migrate deploy`).
6. **Redis.** Les rappels tournent dans une file BullMQ (`billing`), planifiée chaque jour à 8 h UTC. Redis doit être joignable par l'API.

Pour tester en local, exposer l'API par un tunnel (par exemple `cloudflared tunnel --url http://localhost:3001`) et déclarer l'URL du tunnel comme webhook du bac à sable.

## Montants

| Plan | Prix affiché | Payé (XOF) | Variable |
|---|---|---|---|
| Apprenant, mensuel | 19 $ US | 11 500 | `FEDAPAY_PRICE_STARTER_MONTHLY` |
| Apprenant, annuel | 190 $ US | 115 000 | `FEDAPAY_PRICE_STARTER_ANNUAL` |
| Professionnel, mensuel | 49 $ US | 29 000 | `FEDAPAY_PRICE_PRO_MONTHLY` |
| Professionnel, annuel | 490 $ US | 290 000 | `FEDAPAY_PRICE_PRO_ANNUAL` |

L'annuel facture 10 mois (2 mois offerts). Une offre dont la variable XOF est vide n'est pas proposée. Les montants XOF sont fixes : les ajuster à la main si le taux USD/XOF bouge beaucoup.

## Règles d'achat

- **Renouveler le même plan** pendant qu'il est actif : la nouvelle période s'ajoute à la date d'échéance actuelle (aucun jour perdu).
- **Passer d'Apprenant à Professionnel** : le nouveau plan démarre le jour du paiement ; les jours restants ne sont pas reportés (l'interface l'annonce).
- **Passer de Professionnel à Apprenant** pendant une période active : refusé (409). Possible après l'échéance.
- **Abonnement Stripe actif** : le paiement mobile est refusé (409), et inversement.
- Le plan n'est accordé qu'après le webhook `transaction.approved`, une fois la transaction relue chez FedaPay (statut `approved` et montant identique). Une relivraison du webhook ne crédite pas deux fois.

## Rappels, délai de grâce et expiration

| Moment | Effet |
|---|---|
| J-7 | Courriel et notification « Votre abonnement se termine bientôt » |
| J-1 | Rappel |
| J0 (échéance) | Statut `past_due` : l'accès est maintenu, rappel « Délai de grâce » |
| J+3 | Statut `expired`, plan personnel retiré (retour au plan du tenant), courriel d'expiration |

Chaque rappel n'est envoyé qu'une fois par période (table `subscription_reminders`). Le courriel respecte la langue de l'utilisateur et son choix de notifications par courriel.

## Remboursements

Il n'y a pas de remboursement automatique. Pour rembourser :

1. effectuer le remboursement depuis le tableau de bord FedaPay ;
2. retirer le plan à la main en base (`users.plan = NULL`, `subscription_status = 'expired'`) si l'accès doit cesser.

## Points d'API

| Méthode | Route | Rôle |
|---|---|---|
| `GET` | `/api/v1/billing/region` | Éligibilité du visiteur et offres en XOF (public, limité à 10 appels/min) |
| `GET` | `/api/v1/billing/status` | Abonnement, offres Mobile Money, historique des paiements |
| `POST` | `/api/v1/billing/fedapay/checkout` | Lien de paiement FedaPay pour `{ plan, period }` |
| `POST` | `/api/v1/billing/fedapay/webhook` | Réception des événements FedaPay (public, signé) |
