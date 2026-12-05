import { UneBrandLogo } from '../../branding/UneBrandLogo';
import './comingSoon.css';

const prefix = import.meta.env.BASE_URL;

/** Public homepage while the marketing site is rebuilt. */
export function ComingSoon() {
  return <div className="une-coming-soon">
    <main className="une-coming-soon-card">
      <UneBrandLogo className="une-coming-soon-logo" decorative />
      <p className="une-coming-soon-name">UNE Solutions</p>
      <h1>Coming soon</h1>
      <p className="une-coming-soon-line">Our new website is on its way. Your workspace is still here.</p>
      <a className="une-coming-soon-login" href={`${prefix}login`}>Log in</a>
    </main>
  </div>;
}

export default ComingSoon;
