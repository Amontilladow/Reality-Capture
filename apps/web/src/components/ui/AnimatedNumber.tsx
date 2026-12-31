import NumberFlow from '@number-flow/react';
import { canAnimate } from '../../lib/hooks/use-count-up';
import { EASE_OUT_CSS } from '../../lib/motion';

// A whole-number figure whose digits roll when it changes: from 0 the first time it is seen, then from the old
// value to the new one on a live update. Plain text where nothing may move (reduced motion, old browsers, tests).
export function AnimatedNumber({ value, suffix }: { value: number; suffix?: string }) {
  if (!canAnimate()) return <>{value.toLocaleString()}{suffix}</>;
  return (
    <NumberFlow
      value={value}
      suffix={suffix}
      transformTiming={{ duration: 700, easing: EASE_OUT_CSS }}
      spinTiming={{ duration: 900, easing: EASE_OUT_CSS }}
      opacityTiming={{ duration: 300, easing: 'ease-out' }}
    />
  );
}
