import { PageHeader } from '../components/ui/Tabs';
import { Card } from '../components/ui/Card';

export default function Teleconsult() {
  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fade-in">
      <PageHeader
        title="Teleconsultation"
        subtitle="Remote clinician consultation workspace."
        breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Teleconsult' }]}
      />
      <Card>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Teleconsultation is not enabled yet in this version. No sample patients or scripted chat messages are displayed.
        </p>
      </Card>
    </div>
  );
}
