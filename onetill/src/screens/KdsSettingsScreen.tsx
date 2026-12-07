/** KDS > Settings: the kitchen's own settings page. */
import { TopBar } from '../ui/TopBar';
import { KitchenSections } from './CatalogueScreen';

export default function KdsSettingsScreen() {
  return (
    <div className="screen">
      <TopBar title="Kitchen settings" />
      <div className="page">
        <section className="panel">
          <h3>Kitchen sections</h3>
          <p className="muted">Each section (for example Grill, Bar) gets its own tickets. Products and categories are sent to a section.</p>
          <KitchenSections />
        </section>
      </div>
    </div>
  );
}
