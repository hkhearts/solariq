import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Building2, Home, Lock, Mail, ShieldCheck, Sparkles, User } from 'lucide-react';
import { DISCOM_TARIFFS } from '@shared/solarEngine';
import { useAuth } from '@/context/AuthContext';
import { BrandMark } from '@/components/BrandMark';
import { ThemeToggle } from '@/components/ThemeToggle';

export default function AuthPage({ initialMode = 'login' }: { initialMode?: 'login' | 'register' }) {
  const { login, register } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [company, setCompany] = useState('');
  const [category, setCategory] = useState<'residential' | 'commercial'>('residential');
  const [stateDiscom, setStateDiscom] = useState('karnataka-bescom');
  const [city, setCity] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        await login(email, password);
      } else {
        await register({ fullName, email, phone, company, category, stateDiscom, city, password });
      }
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    setError(null);
    setLoading(true);
    try {
      await login('demo@solariq.viryacleantech.com', 'SolarIQ2026!');
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen flex items-center justify-center px-4 py-12 bg-ink">
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-3">
          <div className="flex justify-center">
            <BrandMark />
          </div>
          <h1 className="text-2xl font-extrabold text-ink-text">
            {mode === 'login' ? 'Sign in to Solariq' : 'Create your Solariq Account'}
          </h1>
          <p className="text-xs text-ink-muted">
            Residential ROI, Commercial BOQ, Satellite Solar Intelligence &amp; Persistent AI Analyst
          </p>
        </div>

        <div className="card p-6 sm:p-7">
          <div className="grid grid-cols-2 rounded-lg border border-line bg-ink-mist p-1 mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`rounded-md py-2 text-xs font-semibold transition ${
                mode === 'login' ? 'bg-signal-600 text-white shadow-soft' : 'text-ink-muted hover:text-ink-text'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`rounded-md py-2 text-xs font-semibold transition ${
                mode === 'register' ? 'bg-signal-600 text-white shadow-soft' : 'text-ink-muted hover:text-ink-text'
              }`}
            >
              Register
            </button>
          </div>

          {error && (
            <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label className="label">Full Name</label>
                  <div className="relative">
                    <User className="absolute left-3 top-3 h-4 w-4 text-ink-faint" />
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Ramesh Kumar"
                      className="field pl-9"
                    />
                  </div>
                </div>

                <div>
                  <label className="label">Account Category</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCategory('residential')}
                      className={`flex items-center justify-center gap-2 rounded-lg border py-2.5 text-xs font-semibold transition ${
                        category === 'residential'
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-line bg-ink-mist text-ink-muted'
                      }`}
                    >
                      <Home className="h-3.5 w-3.5" />
                      Residential
                    </button>
                    <button
                      type="button"
                      onClick={() => setCategory('commercial')}
                      className={`flex items-center justify-center gap-2 rounded-lg border py-2.5 text-xs font-semibold transition ${
                        category === 'commercial'
                          ? 'border-signal-600 bg-signal-600/15 text-signal-700 dark:text-signal-300'
                          : 'border-line bg-ink-mist text-ink-muted'
                      }`}
                    >
                      <Building2 className="h-3.5 w-3.5" />
                      Commercial
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="label">State / DISCOM</label>
                    <select
                      value={stateDiscom}
                      onChange={(e) => setStateDiscom(e.target.value)}
                      className="field"
                    >
                      {Object.values(DISCOM_TARIFFS).map((d) => (
                        <option key={d.key} value={d.key}>
                          {d.state} — {d.discom.split('/')[0].trim()}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label">City</label>
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="Bengaluru"
                      className="field"
                    />
                  </div>
                </div>

                {category === 'commercial' && (
                  <div>
                    <label className="label">Company / Organization</label>
                    <input
                      type="text"
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                      placeholder="Organization name"
                      className="field"
                    />
                  </div>
                )}

                <div>
                  <label className="label">Phone (Optional)</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98860 12345"
                    className="field"
                  />
                </div>
              </>
            )}

            <div>
              <label className="label">Email Address</label>
              <div className="relative">
                <Mail className="absolute left-3 top-3 h-4 w-4 text-ink-faint" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="field pl-9"
                />
              </div>
            </div>

            <div>
              <label className="label">Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-3 h-4 w-4 text-ink-faint" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="field pl-9"
                />
              </div>
            </div>

            <button type="submit" disabled={loading} className="btn-primary w-full py-2.5">
              <span>{loading ? 'Authenticating...' : mode === 'login' ? 'Sign In' : 'Create Account'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-5 pt-4 border-t border-line space-y-2">
            <button
              type="button"
              disabled={loading}
              onClick={handleDemoLogin}
              className="btn-secondary w-full py-2 text-xs"
            >
              <Sparkles className="h-3.5 w-3.5" />
              One-Click Demo Evaluation Sign-In
            </button>
            <p className="flex items-center justify-center gap-1.5 text-[11px] text-ink-faint">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              HttpOnly HMAC-SHA256 Session Cookies • User-Isolated Data
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
