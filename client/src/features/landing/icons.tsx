/** Line drawings used only on the landing page (from the prototype): 1.7 stroke in the menus, 1.8 for the arrows beside words. */
export const paths = {
  camera: "M3 7h4l2-3h6l2 3h4v13H3z M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  person: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 5 0 0 1 16 0v2",
  pen: "M4 20l1-5L17 3l4 4L9 19z M14 6l4 4M13 20h8",
  calendar: "M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 15l3 3 5-5",
  sparkle: "M12 3Q12 12 21 12Q12 12 12 21Q12 12 3 12Q12 12 12 3Z M19 2v5m-2.5-2.5h5",
  chart: "M3 20V4m0 16h18M6 15l5-6 4 3 6-7m-5 0h5v5",
  book: "M4 20V5q0-2 2-2h14v15H6a2 2 0 0 0 0 4h14M9 8h6M9 12h4",
  image: "M3 3h18v18H3zM3 17l6-6 4 4 3-3 5 5M17 8a1 1 0 1 0-2 0 1 1 0 1 0 2 0",
  bag: "M4 8h16l1 13H3zM8 10V6a4 4 0 0 1 8 0v4",
  arrow: "M4 12h16m-7-7 7 7-7 7",
} as const;

export function Icon({ name, size }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={name === "arrow" ? 1.8 : 1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
