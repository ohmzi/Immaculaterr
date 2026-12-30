import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Globe, Info, Loader2 } from 'lucide-react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { KeenablePrivacyNotice } from '@/components/WebSearchNotices';

export function KeenableSearchCard(props: {
  flash: ReactNode;
  keyInput: ReactNode;
  enabled: boolean;
  isTesting: boolean;
  canTest: boolean;
  isTogglePending: boolean;
  animateExpand: boolean;
  statusText: string;
  classes: {
    card: string;
    header: string;
    title: string;
    label: string;
    statusPill: string;
    statusDot: string;
    toggleTrack: string;
    toggleThumb: string;
  };
  onTest: () => void;
  onToggle: () => void;
}) {
  const { classes } = props;

  return (
    <div id="vault-keenable" className="relative scroll-mt-24">
      {props.flash}
      <div className={`${classes.card} group`}>
        <div className={classes.header}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-14 h-14 rounded-2xl bg-[#0F0B15] border border-white/10 flex items-center justify-center shadow-inner shrink-0 text-teal-200">
              <span className="transition-[filter] duration-300 will-change-[filter] group-hover:drop-shadow-[0_0_18px_currentColor] group-focus-within:drop-shadow-[0_0_18px_currentColor] group-active:drop-shadow-[0_0_18px_currentColor]">
                <Globe className="w-7 h-7" />
              </span>
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <h2 className={classes.title}>Keenable Search</h2>
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="Keenable API key help"
                    className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-full border border-white/10 bg-white/5 text-white/60 hover:text-white/90 hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white/20"
                  >
                    <Info className="w-4 h-4" />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="w-72 bg-[#0F0B15] border-white/10 text-white shadow-2xl"
                >
                  <div className="space-y-2 text-sm text-white/80">
                    <div>
                      Finds extra titles on the web for recommendations. When Keenable and Google are
                      both on, Keenable is used.
                    </div>
                    <a
                      href="https://docs.keenable.ai/api-keys"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#facc15] hover:text-[#fde68a] underline underline-offset-4"
                    >
                      Get a Keenable API key
                    </a>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>
          <div className="flex flex-col items-end gap-2 shrink-0 self-start">
            <button
              type="button"
              disabled={!props.canTest}
              onClick={props.onTest}
              className={classes.statusPill}
              aria-label={`Keenable Search status: ${props.statusText}`}
            >
              {props.isTesting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <span className={`h-2 w-2 rounded-full ${classes.statusDot}`} />
              )}
              {props.statusText}
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={props.enabled}
              onClick={props.onToggle}
              disabled={props.isTogglePending}
              className={classes.toggleTrack}
              aria-label="Toggle Keenable Search"
            >
              <span className={classes.toggleThumb} />
            </button>
          </div>
        </div>
        <AnimatePresence initial={false}>
          {props.enabled && (
            <motion.div
              initial={props.animateExpand ? { height: 0, opacity: 0 } : false}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              className="overflow-hidden"
            >
              <div className="space-y-3">
                <div>
                  <div className={classes.label}>API Key</div>
                  {props.keyInput}
                </div>
                <KeenablePrivacyNotice />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
