/** Quidtill's own domain: its website at /, and the till's sign-in at /login for every tenant. */
export const isQuidtillHost = (host = window.location.hostname) => /^(www\.)?quidtill\.co\.uk$/i.test(host);

/** A picture or video of the website (public/quidtill/site). */
export const quidtillFile = (name: string) => `${import.meta.env.BASE_URL}quidtill/site/${name}`;
export const quidtillLogo = `${import.meta.env.BASE_URL}quidtill/logo.webp`;
export const quidtillIcon = `${import.meta.env.BASE_URL}quidtill/icon-64.png`;

/** The browser tab and the home screen show Quidtill's icon. */
export function showQuidtillIcon() {
  document.querySelector('link[rel="icon"]')?.setAttribute('href', quidtillIcon);
  document.querySelector('link[rel="icon"]')?.setAttribute('type', 'image/png');
  document.querySelector('link[rel="apple-touch-icon"]')?.setAttribute('href', `${import.meta.env.BASE_URL}quidtill/icon-180.png`);
}

export const quidtillLogin = {
  label: 'Quidtill', eyebrow: 'SMART TILL', tagline: 'Every shop signs in here with its own account.',
  accent: '#1f2a37', logo: quidtillLogo, signInDescription: 'Sign in to open your till.',
};
