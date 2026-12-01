import React, { useState } from 'react';
import { CheckCircle2, Settings, User } from 'lucide-react';
import { DISCOM_TARIFFS } from '@shared/solarEngine';
import { useAuth } from '@/context/AuthContext';

export default function SettingsPage() {
  const { user, updateProfile } = useAuth();
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [company, setCompany] = useState(user?.company || '');
  const [category, setCategory] = useState<'residential' | 'commercial'>(user?.category || 'residential');
  const [stateDiscom, setStateDiscom] = useState(user?.stateDiscom || 'karnataka-bescom');
  const [city, setCity] = useState(user?.city || '');
  const [areaUnit, setAreaUnit] = useState<'sqft' | 'sqm'>(user?.preferences?.areaUnit || 'sqft');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    try {
      await updateProfile({
        fullName,
        phone,
        company,
        category,
        stateDiscom,
        city,
        preferences: { areaUnit, defaultProjectionYears: 20 },
      });
      setSaved(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="card p-5">
        <h1 className="text-xl font-extrabold text-white flex items-center gap-2">
          <Settings className="h-5 w-5 text-emerald-400" />
          Profile &amp; Application Settings
        </h1>
        <p className="text-xs text-ink-muted">
          Manage your Virya Tech Solariq account defaults, preferred DISCOM, and area units.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="card p-6 space-y-5">
        <div className="flex items-center gap-2 border-b border-line pb-3">
          <User className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-bold text-white">Account Profile</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="label">Full Name</label>
            <input className="field" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </div>
          <div>
            <label className="label">Email Address (Read-only)</label>
            <input className="field" value={user?.email || ''} disabled />
          </div>
          <div>
            <label className="label">Phone</label>
            <input className="field" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div>
            <label className="label">Company / Organization</label>
            <input className="field" value={company} onChange={(e) => setCompany(e.target.value)} />
          </div>
          <div>
            <label className="label">Default Consumer Category</label>
            <select className="field" value={category} onChange={(e) => setCategory(e.target.value as any)}>
              <option value="residential">Residential</option>
              <option value="commercial">Commercial / Industrial</option>
            </select>
          </div>
          <div>
            <label className="label">Default State / DISCOM</label>
            <select className="field" value={stateDiscom} onChange={(e) => setStateDiscom(e.target.value)}>
              {Object.values(DISCOM_TARIFFS).map((d) => (
                <option key={d.key} value={d.key}>{d.state} — {d.discom}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Default City</label>
            <input className="field" value={city} onChange={(e) => setCity(e.target.value)} />
          </div>
          <div>
            <label className="label">Preferred Area Unit</label>
            <select className="field" value={areaUnit} onChange={(e) => setAreaUnit(e.target.value as any)}>
              <option value="sqft">Square Feet (sq.ft)</option>
              <option value="sqm">Square Metres (m²)</option>
            </select>
          </div>
        </div>

        {saved && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4" /> Profile &amp; preferences updated.
          </div>
        )}

        <div className="flex justify-end">
          <button type="submit" disabled={saving} className="btn-primary text-xs">
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
