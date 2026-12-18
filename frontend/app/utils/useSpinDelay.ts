import { useEffect, useState } from "react";

/** Delay showing the spinner to avoid flicker, but never block ready content. */
export function useSpinDelay(active: boolean, delay = 150) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }

    const timer = setTimeout(() => setVisible(true), delay);
    return () => clearTimeout(timer);
  }, [active, delay]);

  return active && visible;
}
