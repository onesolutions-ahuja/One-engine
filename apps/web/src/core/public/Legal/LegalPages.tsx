import { useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import './legal.css';
import { UneBrandLogo } from '../../branding/UneBrandLogo';

const prefix = import.meta.env.BASE_URL;
const loginHref = `${prefix}login`;

/** Public UNE Solutions policy. Intentionally independent of the authenticated workspace. */
export function PrivacyPolicyPage(){
  useEffect(()=>{
    const previous=document.title;
    document.title='Privacy Policy | UNE Solutions';
    return ()=>{document.title=previous;};
  },[]);
  return <div className="une-legal-page">
    <header className="une-privacy-header">
      <div className="une-legal-container une-privacy-header-inner">
        <a href={prefix} aria-label="UNE Solutions home"><UneBrandLogo className="une-legal-logo"/></a>
        <a href={prefix}>Back to website <ArrowRight size={16} aria-hidden="true"/></a>
      </div>
    </header>
    <main id="main-content" className="une-legal-container une-privacy-main">
      <p className="une-privacy-eyebrow">UNE SOLUTIONS</p>
      <h1>Privacy Policy</h1>
      <p className="une-privacy-updated">Last updated: 6 November 2026</p>
      <p>UNE Solutions provides business software, online services and a public website. This notice explains the types of personal information that may be handled when you use our website and services, and how to contact us about it. Depending on the service, your organisation may be the controller of information entered into its workspace and UNE Solutions may act on its instructions.</p>
      <section><h2>1. Information we process</h2>
        <p>Depending on the features in use, information may include the contact details you provide when making an enquiry; account and organisation details used to sign in; records and communications entered into a customer's workspace; and technical and security information needed to operate and protect the service. Not every feature collects every category.</p></section>
      <section><h2>2. Why information is used</h2>
        <p>Information is used, as applicable, to provide requested services, authenticate users, maintain security, respond to enquiries, deliver support, operate configured business features and meet legal obligations. Where required, processing relies on an appropriate lawful basis such as contractual necessity, legitimate interests, a legal obligation or consent. Customer-controlled workspace data is handled in accordance with the customer's instructions and applicable agreements.</p></section>
      <section><h2>3. Customer workspaces and other services</h2>
        <p>Business customers manage the accounts, permissions, records and enabled integrations in their own environments. When a request concerns information your employer or another organisation controls, contact that organisation's administrator first. Providers used to host or deliver enabled services may process information according to the relevant customer agreement and safeguards.</p></section>
      <section><h2>4. Storage, security and retention</h2>
        <p>Access restrictions, authentication and technical security measures are used to protect information. No internet service can guarantee absolute security. Retention depends on the nature of the information, applicable customer agreements, configured retention controls and legal requirements. You can contact us for details relevant to your use of our services.</p></section>
      <section><h2>5. Cookies and browser storage</h2>
        <p>Website and application functions may use browser storage and cookies needed for session management, authentication, security and user preferences. Any additional analytics or similar technology, where enabled, should be disclosed and managed in accordance with applicable requirements.</p></section>
      <section><h2>6. Your data protection rights</h2>
        <p>Depending on applicable law and the circumstances, you may have rights to request access to, correction or deletion of your personal data, to object to or restrict processing, and to request portability. You may also be able to withdraw consent and complain to a data protection authority, including the UK's Information Commissioner's Office. Requests about a customer-managed workspace may need to be handled by that customer as controller.</p></section>
      <section><h2>7. Contact and changes to this policy</h2>
        <p>For privacy questions or requests, email <a href="mailto:support@unesolutions.co.uk">support@unesolutions.co.uk</a>. We may revise this notice as our services and processing arrangements change. A new update date will appear above when we publish changes.</p></section>
      <nav className="une-privacy-actions" aria-label="Privacy page navigation">
        <a href={prefix}>UNE Solutions home</a>
        <a href={loginHref}>Client sign in</a>
      </nav>
    </main>
    <footer className="une-privacy-footer"><div className="une-legal-container">© {new Date().getFullYear()} UNE Solutions · <a href="mailto:support@unesolutions.co.uk">Contact support</a></div></footer>
  </div>;
}


/**
 * UX-0010: A public entry point for obtaining the applicable service terms.
 * Legal terms are contractual and must not be fabricated in source code.
 * VITE_TERMS_URL can direct users to the approved published document instead.
 */
export function TermsAccessPage(){
  useEffect(()=>{
    const previous=document.title;
    document.title='Service Terms | UNE Solutions';
    return ()=>{document.title=previous;};
  },[]);
  return <div className="une-legal-page">
    <header className="une-privacy-header">
      <div className="une-legal-container une-privacy-header-inner">
        <a href={prefix} aria-label="UNE Solutions home"><UneBrandLogo className="une-legal-logo"/></a>
        <a href={loginHref}>Back to sign in <ArrowRight size={16} aria-hidden="true"/></a>
      </div>
    </header>
    <main id="main-content" className="une-legal-container une-privacy-main">
      <p className="une-privacy-eyebrow">UNE SOLUTIONS</p>
      <h1>Service Terms</h1>
      <p>For the terms that apply to your organisation's UNE Solutions service, please consult your service agreement or contact your organisation administrator.</p>
      <p>To request a copy of the applicable terms, email <a href="mailto:support@unesolutions.co.uk?subject=Service%20terms%20request">support@unesolutions.co.uk</a>. This information page is not a substitute for your agreed terms.</p>
      <nav className="une-privacy-actions" aria-label="Terms access navigation">
        <a href={loginHref}>Client sign in</a>
        <a href={`${prefix}privacy`}>Privacy Policy</a>
      </nav>
    </main>
    <footer className="une-privacy-footer"><div className="une-legal-container">© {new Date().getFullYear()} UNE Solutions · <a href="mailto:support@unesolutions.co.uk">Contact support</a></div></footer>
  </div>;
}
