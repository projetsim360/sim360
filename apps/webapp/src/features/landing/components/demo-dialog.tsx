import { useState, type ReactNode } from 'react';
import { useIntl } from 'react-intl';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { demoVideoUrls } from '../content/demo-video';
import { usePublicLocale } from '../hooks/use-public-locale';

/**
 * "Voir la démo" opens the product video in a modal, on top of the current page.
 * The video element is mounted only while the dialog is open, so nothing downloads before
 * the click, and closing the dialog stops playback.
 */
export function DemoDialog({ children }: { children: ReactNode }) {
  const { formatMessage } = useIntl();
  const locale = usePublicLocale();
  const [open, setOpen] = useState(false);
  const urls = demoVideoUrls(locale);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="w-[min(96vw,1100px)] max-w-none gap-0 border-white/10 bg-[var(--brand-900)] p-0 sm:rounded-2xl">
        <DialogTitle className="sr-only">{formatMessage({ id: 'demo.videoLabel' })}</DialogTitle>
        {open && (
          <video
            className="aspect-video w-full rounded-2xl bg-black"
            controls
            autoPlay
            playsInline
            poster={urls.poster}
            aria-label={formatMessage({ id: 'demo.videoLabel' })}
          >
            <source src={urls.webm} type="video/webm" />
            <source src={urls.mp4} type="video/mp4" />
            <track kind="subtitles" srcLang="fr" src={urls.vtt.fr} label="Français" default={locale === 'fr'} />
            <track kind="subtitles" srcLang="en" src={urls.vtt.en} label="English" default={locale === 'en'} />
          </video>
        )}
      </DialogContent>
    </Dialog>
  );
}
