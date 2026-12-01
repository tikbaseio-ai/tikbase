import { Bookmark } from 'lucide-react';
import { motion } from 'framer-motion';
import { SPRING } from '@/components/Reveal';

/**
 * One-tap save. A 44px target whatever the visual size; `overlay` is the frosted
 * disc that sits on top of an image.
 */
export function SaveButton({
  saved,
  onToggle,
  overlay = false,
  label = 'product',
  className = '',
}: {
  saved: boolean;
  onToggle: () => void;
  overlay?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={e => { e.preventDefault(); e.stopPropagation(); onToggle(); }}
      aria-label={saved ? `Remove ${label} from saved` : `Save ${label}`}
      aria-pressed={saved}
      data-testid="save-button"
      className={`relative z-10 flex h-11 w-11 items-center justify-center rounded-full transition-colors ${className}`}
    >
      <span
        className={`flex h-9 w-9 items-center justify-center rounded-full ${
          overlay ? 'bg-background/75 backdrop-blur-md shadow-soft' : ''
        }`}
      >
        <motion.span
          key={String(saved)}
          initial={{ scale: saved ? 0.7 : 1 }}
          animate={{ scale: 1 }}
          transition={SPRING}
          className="flex"
        >
          <Bookmark size={18} className={saved ? 'text-primary fill-primary' : 'text-foreground/70'} />
        </motion.span>
      </span>
    </button>
  );
}
