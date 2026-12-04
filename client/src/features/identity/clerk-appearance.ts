/**
 * Clerk forms sit inside AdAura's own heading and layout, so Clerk's header and card chrome
 * are hidden. The class names here are styled in globals.css under "Clerk form controls".
 */
export const clerkFormAppearance = {
  elements: {
    rootBox: "clerk-root",
    cardBox: "clerk-card-box",
    card: "clerk-card",
    header: "clerk-hidden",
    footer: "clerk-footer",
    // The page header already links between sign-in and sign-up.
    footerAction: "clerk-hidden",
    formButtonPrimary: "clerk-primary",
    formFieldInput: "clerk-input",
    formFieldLabel: "clerk-label",
    socialButtonsBlockButton: "clerk-social",
    dividerRow: "clerk-divider",
  },
};
