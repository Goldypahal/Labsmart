import { PageHeader } from '../components/ui/Tabs';
import { Card } from '../components/ui/Card';

export default function Messaging() {
  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fade-in">
      <PageHeader
        title="Clinical Messaging"
        subtitle="Secure clinician-to-laboratory messaging."
        breadcrumbs={[{ label: 'Dashboard', href: '/' }, { label: 'Messaging' }]}
      />
      <Card>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Secure messaging is not enabled yet in this version. No conversations or messages are stored locally.
        </p>
      </Card>
    </div>
  );
}
