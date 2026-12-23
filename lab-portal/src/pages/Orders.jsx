import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, UserPlus, QrCode, FileSpreadsheet, Download, CheckCircle2, XCircle, ShieldCheck } from 'lucide-react';
import DataTable from '../components/ui/DataTable';
import { PageHeader } from '../components/ui/Tabs';
import Button from '../components/ui/Button';
import { StatusBadge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { labApi } from '../services/api';

const STAFF_ROLES = new Set(['SUPER_ADMIN', 'LAB_ADMIN', 'LAB_SUPERVISOR', 'LAB_TECHNICIAN', 'RECEPTIONIST']);
const PATHOLOGIST_ROLES = new Set(['SUPER_ADMIN', 'LAB_SUPERVISOR']);

function getUserRoles(user) {
  if (!user) return [];
  if (Array.isArray(user.roles) && user.roles.length > 0) return user.roles;
  return user.role ? [user.role] : [];
}

export default function Orders() {
  const navigate = useNavigate();
  const user = labApi.getCurrentUser();
  const roles = getUserRoles(user);
  const isStaff = roles.some((r) => STAFF_ROLES.has(r));
  const isPathologist = roles.some((r) => PATHOLOGIST_ROLES.has(r));

  const [samples, setSamples] = useState([]);
  const [patients, setPatients] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  // Modals
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [collectTarget, setCollectTarget] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);

  // Forms
  const [regForm, setRegForm] = useState({ email: '', firstName: '', lastName: '', dateOfBirth: '', gender: 'FEMALE', phoneNumber: '' });
  const [orderForm, setOrderForm] = useState({ patientId: '', testCode: '', priority: 'ROUTINE' });
  const [barcode, setBarcode] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [s, pts, cat] = await Promise.all([
        labApi.getSamples(),
        labApi.getPatients().catch(() => []),
        labApi.getCatalog().catch(() => []),
      ]);
      setSamples(s);
      setPatients(pts);
      setCatalog(cat);
      if (cat.length > 0 && !orderForm.testCode) {
        setOrderForm((prev) => ({ ...prev, testCode: cat[0].code }));
      }
      if (pts.length > 0 && !orderForm.patientId) {
        setOrderForm((prev) => ({ ...prev, patientId: pts[0].id }));
      }
    } catch (err) {
      setActionError(err.message);
    } finally {
      setIsLoading(false);
    }
  };

  const runAction = async (fn, successMsg) => {
    setActionError('');
    setActionSuccess('');
    setBusy(true);
    try {
      await fn();
      if (successMsg) setActionSuccess(successMsg);
      await loadData();
    } catch (err) {
      setActionError(err.message || 'Operation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterPatient = (e) => {
    e.preventDefault();
    runAction(async () => {
      const res = await labApi.registerPatient({
        email: regForm.email,
        firstName: regForm.firstName,
        lastName: regForm.lastName,
        dateOfBirth: regForm.dateOfBirth,
        gender: regForm.gender,
        ...(regForm.phoneNumber ? { phoneNumber: regForm.phoneNumber } : {}),
      });
      setShowRegisterModal(false);
      setOrderForm((prev) => ({ ...prev, patientId: res.data.id }));
      setRegForm({ email: '', firstName: '', lastName: '', dateOfBirth: '', gender: 'FEMALE', phoneNumber: '' });
    }, 'Patient registered.');
  };

  const handleCreateOrder = (e) => {
    e.preventDefault();
    runAction(async () => {
      await labApi.createOrder({
        patientId: orderForm.patientId,
        tests: [orderForm.testCode],
        priority: orderForm.priority,
      });
      setShowOrderModal(false);
    }, 'Lab order created.');
  };

  const handleCollect = (e) => {
    e.preventDefault();
    runAction(async () => {
      await labApi.collectSample(collectTarget.orderId, {
        barcode,
        specimenType: collectTarget.items?.[0]?.specimenType || 'WHOLE_BLOOD',
      });
      setCollectTarget(null);
      setBarcode('');
    }, 'Sample collected.');
  };

  const handleReject = (e) => {
    e.preventDefault();
    runAction(async () => {
      await labApi.rejectSample(rejectTarget.sampleId, rejectReason);
      setRejectTarget(null);
      setRejectReason('');
    }, 'Sample rejected. Recollection is now allowed.');
  };

  const handleDownload = async (reportNumber) => {
    setActionError('');
    try {
      const { blob } = await labApi.downloadReport(reportNumber);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${reportNumber}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setActionError(err.message);
    }
  };

  const columns = [
    {
      key: 'id',
      label: 'Order & Barcode',
      render: (_, s) => (
        <div>
          <span className="font-mono font-bold text-slate-900 dark:text-white block">{s.accessionNumber || s.id}</span>
          <span className="text-[11px] text-teal-600 font-mono flex items-center gap-1">
            <QrCode className="w-3 h-3" /> {s.barcode || 'Not collected'}
          </span>
        </div>
      ),
    },
    {
      key: 'patientName',
      label: 'Patient',
      render: (val, s) => (
        <div>
          <span className="font-semibold text-slate-900 dark:text-white block">{val || 'Unknown patient'}</span>
          <span className="text-[11px] text-slate-400">
            {s.age != null ? `${s.age}y` : '—'} / {s.gender || '—'}
          </span>
        </div>
      ),
    },
    {
      key: 'testPanel',
      label: 'Ordered Panel',
      render: (val) => <span className="font-medium text-xs text-slate-800 dark:text-slate-200">{val || '—'}</span>,
    },
    {
      key: 'lifecycle',
      label: 'Status',
      render: (val) => (val ? <StatusBadge status={val} /> : '—'),
    },
    {
      key: 'actions',
      label: 'Workflow Actions',
      sortable: false,
      render: (_, s) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {isStaff && ['ORDERED', 'SCHEDULED'].includes(s.lifecycle) && (
            <Button variant="primary" size="sm" onClick={() => setCollectTarget(s)}>
              Collect
            </Button>
          )}
          {isStaff && s.sampleStatus === 'COLLECTED' && s.sampleId && (
            <>
              <Button variant="primary" size="sm" onClick={() => runAction(() => labApi.receiveSample(s.sampleId), 'Sample received.')}>
                Receive
              </Button>
              <Button variant="outline" size="sm" icon={XCircle} onClick={() => setRejectTarget(s)}>
                Reject
              </Button>
            </>
          )}
          {isStaff && ['RECEIVED', 'PROCESSING', 'RESULT_ENTERED'].includes(s.lifecycle) && (
            <Button variant="primary" size="sm" icon={FileSpreadsheet} onClick={() => navigate(`/results?sampleId=${s.id}`)}>
              Enter Results
            </Button>
          )}
          {isStaff && s.lifecycle === 'RESULT_ENTERED' && (
            <Button variant="outline" size="sm" icon={CheckCircle2} onClick={() => runAction(() => labApi.validateResults(s.orderId), 'Results validated.')}>
              Validate
            </Button>
          )}
          {isPathologist && s.lifecycle === 'VALIDATED' && (
            <Button variant="primary" size="sm" icon={ShieldCheck} onClick={() => runAction(() => labApi.authorizeResults(s.orderId), 'Results authorized.')}>
              Authorize
            </Button>
          )}
          {isPathologist && s.lifecycle === 'VERIFIED' && (
            <Button variant="primary" size="sm" onClick={() => runAction(() => labApi.releaseReport(s.orderId), 'Report released.')}>
              Release PDF
            </Button>
          )}
          {s.reportNumber && (
            <Button variant="outline" size="sm" icon={Download} onClick={() => handleDownload(s.reportNumber)}>
              Download PDF
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6 animate-fade-in">
      <PageHeader
        title="Specimen Accessioning & Intake Queue"
        subtitle="Patient registration, order creation, sample collection, result validation, authorization, and PDF release."
        breadcrumbs={[{ label: 'LIMS Dashboard', href: '/dashboard' }, { label: 'Accessioning' }]}
        actions={
          isStaff && (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" icon={UserPlus} onClick={() => setShowRegisterModal(true)}>
                Register Patient
              </Button>
              <Button variant="primary" size="sm" icon={Plus} onClick={() => setShowOrderModal(true)}>
                Create Order
              </Button>
            </div>
          )
        }
      />

      {actionError && (
        <div role="alert" className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 rounded-xl text-xs">
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div role="status" className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 rounded-xl text-xs">
          {actionSuccess}
        </div>
      )}

      <DataTable
        columns={columns}
        data={samples}
        searchKey="patientName"
        searchPlaceholder="Search orders by patient name..."
        isLoading={isLoading}
      />

      {showRegisterModal && (
        <Modal isOpen={true} onClose={() => setShowRegisterModal(false)} title="Register Patient">
          <form onSubmit={handleRegisterPatient} className="space-y-3 text-xs">
            <input type="text" placeholder="First Name" required value={regForm.firstName} onChange={(e) => setRegForm({ ...regForm, firstName: e.target.value })} className="w-full px-3 py-2 border rounded-lg" />
            <input type="text" placeholder="Last Name" required value={regForm.lastName} onChange={(e) => setRegForm({ ...regForm, lastName: e.target.value })} className="w-full px-3 py-2 border rounded-lg" />
            <input type="email" placeholder="Email" required value={regForm.email} onChange={(e) => setRegForm({ ...regForm, email: e.target.value })} className="w-full px-3 py-2 border rounded-lg" />
            <input type="date" required value={regForm.dateOfBirth} onChange={(e) => setRegForm({ ...regForm, dateOfBirth: e.target.value })} className="w-full px-3 py-2 border rounded-lg" />
            <select value={regForm.gender} onChange={(e) => setRegForm({ ...regForm, gender: e.target.value })} className="w-full px-3 py-2 border rounded-lg">
              <option value="FEMALE">FEMALE</option>
              <option value="MALE">MALE</option>
              <option value="OTHER">OTHER</option>
              <option value="UNKNOWN">UNKNOWN</option>
            </select>
            <input type="text" placeholder="Phone (optional)" value={regForm.phoneNumber} onChange={(e) => setRegForm({ ...regForm, phoneNumber: e.target.value })} className="w-full px-3 py-2 border rounded-lg" />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowRegisterModal(false)}>Cancel</Button>
              <Button type="submit" variant="primary" size="sm" isLoading={busy}>Register</Button>
            </div>
          </form>
        </Modal>
      )}

      {showOrderModal && (
        <Modal isOpen={true} onClose={() => setShowOrderModal(false)} title="Create Lab Order">
          <form onSubmit={handleCreateOrder} className="space-y-3 text-xs">
            <select required value={orderForm.patientId} onChange={(e) => setOrderForm({ ...orderForm, patientId: e.target.value })} className="w-full px-3 py-2 border rounded-lg">
              <option value="">Select patient...</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({p.mrn})</option>
              ))}
            </select>
            <select required value={orderForm.testCode} onChange={(e) => setOrderForm({ ...orderForm, testCode: e.target.value })} className="w-full px-3 py-2 border rounded-lg">
              <option value="">Select test...</option>
              {catalog.map((t) => (
                <option key={t.id} value={t.code}>{t.name} ({t.code})</option>
              ))}
            </select>
            <select value={orderForm.priority} onChange={(e) => setOrderForm({ ...orderForm, priority: e.target.value })} className="w-full px-3 py-2 border rounded-lg">
              <option value="ROUTINE">ROUTINE</option>
              <option value="URGENT">URGENT</option>
              <option value="STAT">STAT</option>
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setShowOrderModal(false)}>Cancel</Button>
              <Button type="submit" variant="primary" size="sm" isLoading={busy}>Create Order</Button>
            </div>
          </form>
        </Modal>
      )}

      {collectTarget && (
        <Modal isOpen={true} onClose={() => setCollectTarget(null)} title={`Collect Sample (${collectTarget.accessionNumber})`}>
          <form onSubmit={handleCollect} className="space-y-3 text-xs">
            <input type="text" placeholder="Unique sample barcode" required value={barcode} onChange={(e) => setBarcode(e.target.value)} className="w-full px-3 py-2 border rounded-lg font-mono" />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setCollectTarget(null)}>Cancel</Button>
              <Button type="submit" variant="primary" size="sm" isLoading={busy}>Confirm Collection</Button>
            </div>
          </form>
        </Modal>
      )}

      {rejectTarget && (
        <Modal isOpen={true} onClose={() => setRejectTarget(null)} title={`Reject Sample (${rejectTarget.barcode})`}>
          <form onSubmit={handleReject} className="space-y-3 text-xs">
            <textarea rows={3} placeholder="Reason for rejection (min 5 chars)" required value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} className="w-full px-3 py-2 border rounded-lg" />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setRejectTarget(null)}>Cancel</Button>
              <Button type="submit" variant="primary" size="sm" isLoading={busy}>Reject Sample</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
