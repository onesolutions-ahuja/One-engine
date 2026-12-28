/** Quidtill's own domain: its website at /, and the till's sign-in at /login for every tenant. */
export const isQuidtillHost = (host = window.location.hostname) => /^(www\.)?quidtill\.co\.uk$/i.test(host);

export const quidtillLogin = {
  label: 'Quidtill', eyebrow: 'SMART TILL', tagline: 'Every shop signs in here with its own account.',
  accent: '#15703a', signInDescription: 'Sign in to open your till.',
};
