import {
  useEffect,
  useLayoutEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import type { WorldCoordinates } from "../../../../shared/world";
import "./worldAgentBubble.css";

const spring = {
  type: "spring",
  stiffness: 430,
  damping: 21,
  mass: 0.85,
} as const;

// @lat: [[world-preview#Agent marker bubble]]
export default function WorldAgentBubble({
  anchor,
  mount,
  close,
  children,
}: {
  anchor: WorldCoordinates;
  mount: (anchor: WorldCoordinates, element: HTMLElement) => () => void;
  close: () => void;
  children: ReactNode;
}): ReactElement {
  const [element] = useState(() => document.createElement("div"));
  const reduced = useReducedMotion();
  const present = useIsPresent();
  const [longitude, latitude] = anchor;

  useLayoutEffect(() => {
    const unmount = mount([longitude, latitude], element);
    element.querySelector("button")?.focus({ preventScroll: true });
    return unmount;
  }, [element, latitude, longitude, mount]);

  useEffect(() => {
    if (!present) return;
    const escape = (event: KeyboardEvent): void => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !(event.target instanceof HTMLSelectElement)
      )
        close();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [close, present]);

  return createPortal(
    <motion.div
      className="world-agent-bubble"
      inert={!present}
      onClick={(event) => event.stopPropagation()}
      initial={reduced ? false : { opacity: 0, scale: 0.88, y: 9 }}
      animate={{
        opacity: 1,
        scale: 1,
        y: 0,
        transition: reduced
          ? { duration: 0 }
          : { scale: spring, y: spring, opacity: { duration: 0.14 } },
      }}
      exit={{
        opacity: 0,
        scale: reduced ? 1 : 0.94,
        y: reduced ? 0 : 5,
        transition: { duration: reduced ? 0 : 0.16, ease: "easeOut" },
      }}
    >
      {children}
    </motion.div>,
    element,
  );
}
