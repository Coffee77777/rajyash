'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Image from 'next/image';
import { useLang } from '../../contexts/LanguageContext';
import LanguageSelector from '../../components/LanguageSelector';
import { t } from '../../lib/translations';

function playNotificationSound() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();
    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);
    oscillator.frequency.setValueAtTime(880, ctx.currentTime);
    oscillator.frequency.setValueAtTime(660, ctx.currentTime + 0.1);
    gainNode.gain.setValueAtTime(0.3, ctx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    oscillator.start(ctx.currentTime);
    oscillator.stop(ctx.currentTime + 0.4);
  } catch(e) {}
}

const API = 'https://slipms.com/rajyash-api';

type Trip = {
  id: number;
  request_id: number;
  status: string;
  created_at: string;
  food_type: string;
  approx_kg: number | null;
  pickup_address: string;
  pickup_lat?: number | null;
  pickup_lng?: number | null;
  ready_by: string;
  donor_name: string;
  donor_phone: string;
  donor_address: string;
  sub_driver_name?: string;
  sub_driver_phone?: string;
};

type Claim = {
  claim_id: number;
  claim_status: 'pending' | 'claimed';
  request_id: number;
  food_type: string;
  food_items?: string;
  food_count?: number;
  approx_kg?: number;
  pickup_address: string;
  pickup_lat?: number;
  pickup_lng?: number;
  ready_by: string;
  request_status: string;
  donor_name: string;
  donor_phone: string;
  trip_id?: number;
  sub_driver_name?: string;
  sub_driver_phone?: string;
  trip_status?: string;
};

const STEPS = [
  { status: 'assigned',     label: 'Assigned',    icon: '📋' },
  { status: 'accepted',     label: 'Accepted',    icon: '✓'  },
  { status: 'ride_started', label: 'Ride Started', icon: '🚗' },
  { status: 'picked_up',    label: 'Picked Up',    icon: '📦' },
  { status: 'delivered',    label: 'Delivered',    icon: '✅' },
];

const NEXT_ACTION: Record<string, { labelKey: string; next: string; color: string }> = {
  assigned:     { labelKey: 'driver.startRide',     next: 'ride_started', color: '#f97316' },
  accepted:     { labelKey: 'driver.startRide',     next: 'ride_started', color: '#f97316' },
  ride_started: { labelKey: 'driver.markPickedUp',  next: 'picked_up',    color: '#06b6d4' },
  picked_up:    { labelKey: 'driver.markDelivered', next: 'delivered',    color: '#22c55e' },
};

export default function DriverPage() {
  const { lang } = useLang();
  const [token, setToken] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginErr, setLoginErr] = useState('');
  const [logging, setLogging] = useState(false);
  const [driverName, setDriverName] = useState('');

  const [trips, setTrips] = useState<Trip[]>([]);
  const [loading, setLoading] = useState(false);
  const [advancing, setAdvancing] = useState<number | null>(null);
  const [advErr, setAdvErr] = useState('');

  const [isCaptain, setIsCaptain] = useState(false);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [claimsLoading, setClaimsLoading] = useState(false);
  const [claiming, setClaiming] = useState<number | null>(null);
  const [claimErr, setClaimErr] = useState('');
  const [subDriverModal, setSubDriverModal] = useState<{ tripId: number; requestId: number } | null>(null);
  const [subDriverForm, setSubDriverForm] = useState({ name: '', phone: '' });
  const [subDriverSaving, setSubDriverSaving] = useState(false);
  const [subDriverErr, setSubDriverErr] = useState('');

  // Pickup photo modal
  const [pickupModal, setPickupModal] = useState<Trip | null>(null);
  const [pickupPhoto, setPickupPhoto] = useState<File | null>(null);
  const [pickupPreview, setPickupPreview] = useState<string | null>(null);
  const [pickupErr, setPickupErr] = useState('');
  const lastClaimCountRef = useRef(-1);
  const pickupFileRef = useRef<HTMLInputElement>(null);

  // Delivery photo modal
  const [deliveryModal, setDeliveryModal] = useState<Trip | null>(null);
  const [deliveryPhotos, setDeliveryPhotos] = useState<File[]>([]);
  const [deliveryPreviews, setDeliveryPreviews] = useState<string[]>([]);
  const [deliveryErr, setDeliveryErr] = useState('');
  const deliveryFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = sessionStorage.getItem('rj_driver_token');
    const n = sessionStorage.getItem('rj_driver_name');
    if (t) { setToken(t); setDriverName(n || ''); }
    // fetchClaims is called in the token-dependent useEffect below
  }, []);

  const fetchTrips = useCallback(async (tok: string) => {
    setLoading(true);
    try {
      const res = await fetch(`${API}/trips.php`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (res.ok) {
        const data = await res.json();
        setTrips(data);
        // Notify on new assigned trips — persist seen IDs in sessionStorage
        {
          const stored = JSON.parse(sessionStorage.getItem('rj_seen_trips') || '[]');
          const seen = new Set<number>(stored);
          let hasNew = false;
          data.forEach((t: {id: number; status: string; donor_name?: string}) => {
            if (t.status === 'assigned' && !seen.has(t.id)) {
              hasNew = true;
              if (Notification.permission === 'granted') {
                new Notification('New trip assigned! 🚗', {
                  body: t.donor_name ? `Pickup from ${t.donor_name}` : 'A new pickup has been assigned to you.',
                  icon: '/rajyash-logo.png',
                });
              }
              seen.add(t.id);
            }
          });
          if (hasNew) playNotificationSound();
          data.forEach((t: {id: number}) => seen.add(t.id));
          sessionStorage.setItem('rj_seen_trips', JSON.stringify([...seen]));
        }
      } else if (res.status === 401) {
        sessionStorage.removeItem('rj_driver_token');
        sessionStorage.removeItem('rj_driver_name');
        setToken(null);
      } else {
        // non-401 error — keep showing existing trips, don't wipe the list
        console.error('fetchTrips failed', res.status);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchClaims = useCallback(async (tok: string) => {
    setClaimsLoading(true);
    try {
      const res = await fetch(`${API}/claims.php`, { headers: { Authorization: `Bearer ${tok}` } });
      if (res.status === 403) { setIsCaptain(false); return; }
      if (res.ok) {
        const data = await res.json();
        setClaims(data);
        setIsCaptain(true);
        // Sound notification for new pending claims (new requests assigned to this captain)
        const pendingCount = data.filter((c: {claim_status: string}) => c.claim_status === 'pending').length;
        if (lastClaimCountRef.current >= 0 && pendingCount > lastClaimCountRef.current) {
          playNotificationSound();
        }
        lastClaimCountRef.current = pendingCount;
      }
    } finally {
      setClaimsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (token) { fetchTrips(token); fetchClaims(token); }
  }, [token, fetchTrips, fetchClaims]);

  useEffect(() => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    const iv = setInterval(() => { fetchTrips(token); fetchClaims(token); }, 30000);
    return () => clearInterval(iv);
  }, [token, fetchTrips, fetchClaims]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginErr('');
    setLogging(true);
    try {
      const res = await fetch(`${API}/auth.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, password }),
      });
      const data = await res.json();
      if (!res.ok) { setLoginErr(data.error || 'Login failed'); return; }
      if (data.user?.role !== 'driver') { setLoginErr('Driver access only'); return; }
      sessionStorage.setItem('rj_driver_token', data.token);
      sessionStorage.setItem('rj_driver_name', data.user.name);
      setToken(data.token);
      setDriverName(data.user.name);
      fetchClaims(data.token);
    } finally {
      setLogging(false);
    }
  }

  async function advanceTrip(trip: Trip, photoFile?: File, photoType?: 'pickup' | 'delivery') {
    const action = NEXT_ACTION[trip.status];
    if (!action) return;

    // Intercept picked_up — require pickup photo
    if (action.next === 'picked_up' && !photoFile) {
      setPickupModal(trip);
      setPickupPhoto(null);
      setPickupPreview(null);
      setPickupErr('');
      return;
    }

    // Intercept delivered — require delivery photo
    if (action.next === 'delivered' && !photoFile) {
      setDeliveryModal(trip);
      setDeliveryPhotos([]);
      setDeliveryPreviews([]);
      setDeliveryErr('');
      return;
    }

    setAdvancing(trip.id);
    setAdvErr('');
    try {
      let res: Response;
      if (photoFile) {
        // Use POST — PHP only populates $_FILES on POST, not PUT
        const fd = new FormData();
        fd.append('status', action.next);
        const fieldName = photoType === 'delivery' ? 'delivery_photo' : 'pickup_photo';
        fd.append(fieldName, photoFile);
        res = await fetch(`${API}/trips.php?id=${trip.id}&status=${action.next}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
        });
      } else {
        res = await fetch(`${API}/trips.php?id=${trip.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ status: action.next }),
        });
      }
      if (res.ok) {
        setPickupModal(null);
        setPickupPhoto(null);
        setPickupPreview(null);
        await fetchTrips(token!);
        if (action.next === 'ride_started') {
          const mapsUrl = (trip.pickup_lat && trip.pickup_lng)
            ? `https://www.google.com/maps/dir/?api=1&destination=${trip.pickup_lat},${trip.pickup_lng}`
            : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(trip.pickup_address)}`;
          window.open(mapsUrl, '_blank');
        }
      } else {
        const errData = await res.json().catch(() => ({}));
        setAdvErr((errData as {error?: string}).error || 'Action failed, please try again');
      }
    } finally {
      setAdvancing(null);
    }
  }

  function handlePickupPhoto(file: File | null) {
    if (!file) return;
    setPickupPhoto(file);
    const reader = new FileReader();
    reader.onload = e => setPickupPreview(e.target?.result as string);
    reader.readAsDataURL(file);
  }

  async function submitPickup() {
    if (!pickupModal) return;
    if (!pickupPhoto) { setPickupErr('Please take or upload a photo of the food before marking as picked up.'); return; }
    setPickupErr('');
    await advanceTrip(pickupModal, pickupPhoto, 'pickup');
  }

  function handleDeliveryPhoto(file: File | null) {
    if (!file) return;
    if (deliveryPhotos.length >= 3) return;
    const reader = new FileReader();
    reader.onload = e => {
      setDeliveryPhotos(prev => [...prev, file]);
      setDeliveryPreviews(prev => [...prev, e.target?.result as string]);
    };
    reader.readAsDataURL(file);
  }

  function removeDeliveryPhoto(index: number) {
    setDeliveryPhotos(prev => prev.filter((_, i) => i !== index));
    setDeliveryPreviews(prev => prev.filter((_, i) => i !== index));
  }

  async function submitDelivery() {
    if (!deliveryModal) return;
    if (deliveryPhotos.length === 0) { setDeliveryErr('Please take or upload at least one photo confirming delivery.'); return; }
    setDeliveryErr('');
    // Pass the first photo to advanceTrip; the rest will be appended in formData
    setAdvancing(deliveryModal.id);
    try {
      const action = NEXT_ACTION[deliveryModal.status];
      if (!action) return;
      const fd = new FormData();
      fd.append('status', action.next);
      deliveryPhotos.forEach(p => fd.append('delivery_photo[]', p));
      const res = await fetch(`${API}/trips.php?id=${deliveryModal.id}&status=${action.next}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      if (res.ok) {
        setDeliveryModal(null);
        setDeliveryPhotos([]);
        setDeliveryPreviews([]);
        await fetchTrips(token!);
      } else {
        const errData = await res.json().catch(() => ({}));
        setDeliveryErr((errData as {error?: string}).error || 'Action failed, please try again');
      }
    } finally {
      setAdvancing(null);
    }
  }

  async function claimRequest(requestId: number) {
    setClaimErr('');
    setClaiming(requestId);
    try {
      const res = await fetch(`${API}/claims.php`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ request_id: requestId }),
      });
      const d = await res.json();
      if (res.ok) {
        await fetchClaims(token!);
        await fetchTrips(token!);
      } else {
        setClaimErr(d.error || 'Failed to claim');
      }
    } finally {
      setClaiming(null);
    }
  }

  async function saveSubDriver() {
    if (!subDriverModal) return;
    setSubDriverErr('');
    setSubDriverSaving(true);
    try {
      const res = await fetch(`${API}/claims.php?id=${subDriverModal.tripId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ sub_driver_name: subDriverForm.name, sub_driver_phone: subDriverForm.phone }),
      });
      const d = await res.json();
      if (res.ok) {
        setSubDriverModal(null);
        setSubDriverForm({ name: '', phone: '' });
        await fetchClaims(token!);
        await fetchTrips(token!);
      } else {
        setSubDriverErr(d.error || 'Failed to save');
      }
    } finally {
      setSubDriverSaving(false);
    }
  }

  function logout() {
    sessionStorage.removeItem('rj_driver_token');
    sessionStorage.removeItem('rj_driver_name');
    setToken(null);
    setTrips([]);
    setClaims([]);
    setIsCaptain(false);
  }

  // ── LOGIN ─────────────────────────────────────────────────────────
  if (!token) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', fontFamily: 'Inter, system-ui, sans-serif', overflowX: 'hidden', maxWidth: '100vw' }}>

        {/* ── LEFT BRAND PANEL ── */}
        <div className="driver-login-left" style={{
          flex: '0 0 45%', background: 'linear-gradient(160deg, #0F3D1F 0%, #1B5E38 60%, #0F3D1F 100%)',
          display: 'flex', flexDirection: 'column', padding: '52px 48px',
          position: 'relative', overflow: 'hidden',
        }}>
          {/* Dot pattern overlay */}
          <div style={{
            position: 'absolute', inset: 0, opacity: 0.06, pointerEvents: 'none',
            backgroundImage: 'radial-gradient(circle, #fff 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}/>
          {/* Decorative circle */}
          <div style={{
            position: 'absolute', bottom: -80, right: -80,
            width: 320, height: 320, borderRadius: '50%',
            background: 'rgba(196,150,60,0.08)', pointerEvents: 'none',
          }}/>

          {/* Logo */}
          <div style={{ position: 'relative', zIndex: 1 }}>
            <Image
              src="/rajyash-logo.png" alt="Rajyash Foundation" width={160} height={60}
              style={{ objectFit: 'contain', objectPosition: 'left', filter: 'brightness(0) invert(1)' }}
            />
          </div>

          {/* Center content */}
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', position: 'relative', zIndex: 1 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '2px', color: 'rgba(196,150,60,0.9)', textTransform: 'uppercase', marginBottom: 16 }}>
              DRIVER PORTAL
            </div>
            <h2 style={{ fontSize: 'clamp(26px,3vw,36px)', fontWeight: 900, color: '#fff', lineHeight: 1.15, letterSpacing: '-1px', marginBottom: 16 }}>
              Your trips,<br />ready to roll.
            </h2>
            <p style={{ color: 'rgba(168,197,181,0.75)', fontSize: 15, lineHeight: 1.7, maxWidth: 280, marginBottom: 40 }}>
              See your assigned pickups, update trip status in one tap, and help meals reach the right hands.
            </p>

            {/* Feature list */}
            {[
              { icon: '📋', label: 'View Assigned Trips' },
              { icon: '🚗', label: 'Start & Track Rides' },
              { icon: '📦', label: 'Confirm Deliveries' },
            ].map(f => (
              <div key={f.label} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                <div style={{
                  width: 34, height: 34, borderRadius: 10,
                  background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.12)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 15, flexShrink: 0,
                }}>{f.icon}</div>
                <span style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13, fontWeight: 500 }}>{f.label}</span>
              </div>
            ))}
          </div>

          {/* Bottom tagline */}
          <div style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 24, height: 1, background: 'rgba(196,150,60,0.4)' }}/>
            <p style={{ color: 'rgba(196,150,60,0.5)', fontSize: 12, fontWeight: 300, fontStyle: 'italic' }}>
              We rise by lifting others
            </p>
          </div>
        </div>

        {/* ── RIGHT FORM PANEL ── */}
        <div className="driver-login-right" style={{
          flex: 1, background: '#FDFBF7', display: 'flex', alignItems: 'center', justifyContent: 'center',
          padding: '48px 40px', position: 'relative',
        }}>
          <div style={{ position:'absolute', top:16, right:20 }}>
            <LanguageSelector />
          </div>
          {/* Accent bar */}
          <div style={{
            position: 'absolute', left: 0, top: '15%', bottom: '15%', width: 4,
            background: 'linear-gradient(to bottom, #C4963C, #f97316)',
            borderRadius: '0 4px 4px 0',
          }}/>

          <div style={{ width: '100%', maxWidth: 380 }}>
            <div style={{ marginBottom: 36 }}>
              <h1 style={{ fontSize: 30, fontWeight: 900, color: '#0F3D1F', letterSpacing: '-0.8px', marginBottom: 6 }}>
                {t(lang, 'driver.welcome')}
              </h1>
              <p style={{ color: '#6B8A7A', fontSize: 14 }}>{t(lang, 'driver.subtitle')}</p>
            </div>

            <form onSubmit={handleLogin}>
              <div style={{ marginBottom: 18 }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#1B5E38', letterSpacing: '0.5px', marginBottom: 7, textTransform: 'uppercase' }}>
                  {t(lang, 'driver.phone')}
                </label>
                <input
                  type="tel" required value={phone} onChange={e => setPhone(e.target.value)}
                  placeholder="10-digit mobile number"
                  style={{
                    width: '100%', padding: '13px 16px', boxSizing: 'border-box',
                    border: '1.5px solid #DDE8D8', borderRadius: 12,
                    fontSize: 15, fontFamily: 'inherit', color: '#0F3D1F',
                    background: '#fff', outline: 'none',
                    transition: 'border-color 0.2s, box-shadow 0.2s',
                  }}
                  onFocus={e => { e.target.style.borderColor = '#1B5E38'; e.target.style.boxShadow = '0 0 0 3px rgba(27,94,56,0.1)'; }}
                  onBlur={e => { e.target.style.borderColor = '#DDE8D8'; e.target.style.boxShadow = 'none'; }}
                />
              </div>

              <div style={{ marginBottom: 28 }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#1B5E38', letterSpacing: '0.5px', marginBottom: 7, textTransform: 'uppercase' }}>
                  {t(lang, 'driver.password')}
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    type={showPassword ? 'text' : 'password'} required value={password} onChange={e => setPassword(e.target.value)}
                    placeholder="••••••••"
                    style={{
                      width: '100%', padding: '13px 48px 13px 16px', boxSizing: 'border-box',
                      border: '1.5px solid #DDE8D8', borderRadius: 12,
                      fontSize: 15, fontFamily: 'inherit', color: '#0F3D1F',
                      background: '#fff', outline: 'none',
                      transition: 'border-color 0.2s, box-shadow 0.2s',
                    }}
                    onFocus={e => { e.target.style.borderColor = '#1B5E38'; e.target.style.boxShadow = '0 0 0 3px rgba(27,94,56,0.1)'; }}
                    onBlur={e => { e.target.style.borderColor = '#DDE8D8'; e.target.style.boxShadow = 'none'; }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(p => !p)}
                    style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', padding: 4, color: '#6B7280', fontSize: 18, lineHeight: 1 }}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? '🙈' : '👁️'}
                  </button>
                </div>
              </div>

              {loginErr && (
                <div style={{
                  background: '#fef2f2', border: '1px solid #fca5a5',
                  borderRadius: 10, padding: '10px 14px', color: '#dc2626',
                  fontSize: 13, fontWeight: 600, marginBottom: 20,
                }}>
                  ⚠️ {loginErr}
                </div>
              )}

              <button type="submit" disabled={logging} style={{
                width: '100%', padding: '15px', border: 'none', borderRadius: 12,
                background: logging ? '#9ca3af' : 'linear-gradient(135deg, #f97316, #fb923c)',
                color: '#fff', fontSize: 15, fontWeight: 800, letterSpacing: '0.3px',
                cursor: logging ? 'not-allowed' : 'pointer',
                boxShadow: logging ? 'none' : '0 4px 20px rgba(249,115,22,0.35)',
                transition: 'all 0.2s',
              }}>
                {t(lang, logging ? 'driver.signingIn' : 'driver.signin')}
              </button>
            </form>

            <p style={{ textAlign: 'center', fontSize: 12, color: '#A8B5AD', marginTop: 24 }}>
              {t(lang, 'driver.accessOnly')}
            </p>
          </div>
        </div>

        <style>{`
          @media (max-width: 640px) {
            .driver-login-left { display: none !important; }
            .driver-login-right { padding: 32px 20px !important; }
          }
        `}</style>
      </div>
    );
  }

  // ── DRIVER DASHBOARD ──────────────────────────────────────────────
  const activeTrips   = trips.filter(t => t.status !== 'delivered' && t.status !== 'cancelled');
  const completedTrips = trips.filter(t => t.status === 'delivered' || t.status === 'cancelled');

  const TRIP_STATUS_COLOR: Record<string, { bg: string; text: string; dot: string }> = {
    assigned:     { bg:'#fef9ec', text:'#92400e', dot:'#f59e0b' },
    accepted:     { bg:'#eef2ff', text:'#3730a3', dot:'#6366f1' },
    ride_started: { bg:'#fff7ed', text:'#9a3412', dot:'#f97316' },
    picked_up:    { bg:'#ecfeff', text:'#155e75', dot:'#06b6d4' },
    delivered:    { bg:'#f0fdf4', text:'#166534', dot:'#22c55e' },
    cancelled:    { bg:'#f9fafb', text:'#4b5563', dot:'#9ca3af' },
  };
  return (
    <div style={{ minHeight:'100vh', background:'#f1f5f9', fontFamily:'Inter,system-ui,sans-serif', overflowX:'hidden', width:'100%' }}>
      <style>{`
        @media (max-width: 480px) {
          .trip-card-actions { flex-wrap: wrap !important; }
          .trip-card-actions a, .trip-card-actions button { min-width: 0 !important; flex: 1 1 auto !important; }
          .drv-name-block { display: none !important; }
          .drv-header-btn span { display: none !important; }
          .drv-header-btn { padding: 7px 10px !important; }
        }
      `}</style>

      {/* ── HEADER ── */}
      <div style={{
        background:'#fff', borderBottom:'1px solid #e2e8f0',
        padding:'0 12px', height:56,
        display:'flex', alignItems:'center', justifyContent:'space-between',
        position:'sticky', top:0, zIndex:100,
        boxShadow:'0 1px 3px rgba(0,0,0,0.06)',
        width:'100%', boxSizing:'border-box', overflow:'hidden',
      }}>
        <div style={{ display:'flex', alignItems:'center', gap:8, minWidth:0, flex:1 }}>
          <Image src="/rajyash-logo.png" alt="Rajyash Foundation" width={80} height={28} style={{ objectFit:'contain', flexShrink:0 }} priority />
          <div style={{ width:1, height:20, background:'#e2e8f0', flexShrink:0 }}/>
          <div className="drv-name-block" style={{ minWidth:0, overflow:'hidden' }}>
            <div style={{ fontWeight:700, color:'#0f172a', fontSize:13, lineHeight:1.1, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{driverName || 'Driver'}</div>
            <div style={{ fontSize:10, color:'#94a3b8' }}>{t(lang, 'driver.portal')}</div>
          </div>
        </div>
        <div style={{ display:'flex', gap:4, alignItems:'center', flexShrink:0 }}>
          <LanguageSelector />
          <button className="drv-header-btn" onClick={()=>{ fetchTrips(token!); fetchClaims(token!); }} style={{
            padding:'7px 10px', borderRadius:8, border:'1.5px solid #e2e8f0',
            background:'#fff', color:'#64748b', cursor:'pointer', fontSize:13, fontWeight:500,
            display:'flex', alignItems:'center', gap:4,
          }}>↻</button>
          <button className="drv-header-btn" onClick={logout} style={{
            padding:'7px 10px', borderRadius:8, border:'1.5px solid #fecaca',
            background:'#fef2f2', color:'#dc2626', cursor:'pointer', fontSize:12, fontWeight:600,
            display:'flex', alignItems:'center', gap:4,
          }}>⤴ <span>Out</span></button>
        </div>
      </div>

      {/* ── STATS STRIP ── */}
      {trips.length > 0 && (() => {
        const now = new Date();
        const thisMonth = trips.filter(t => t.status === 'delivered' && new Date(t.created_at).getMonth() === now.getMonth() && new Date(t.created_at).getFullYear() === now.getFullYear()).length;
        const total = trips.filter(t => t.status === 'delivered').length;
        const active = trips.filter(t => !['delivered','cancelled'].includes(t.status)).length;
        return (
          <div style={{ background:'#fff', borderBottom:'1px solid #e2e8f0', padding:'10px 16px' }}>
            <div style={{ maxWidth:640, margin:'0 auto', display:'flex', gap:0 }}>
              {[
                { labelKey:'driver.active', val: active, color:'#f97316', bg:'#fff7ed' },
                { labelKey:'driver.thisMonth', val: thisMonth, color:'#6366f1', bg:'#eef2ff' },
                { labelKey:'driver.totalDone', val: total, color:'#22c55e', bg:'#f0fdf4' },
              ].map((s,i,arr) => (
                <div key={s.labelKey} style={{ flex:1, textAlign:'center', padding:'6px 0', borderRight: i<arr.length-1 ? '1px solid #f1f5f9' : 'none' }}>
                  <div style={{ fontSize:20, fontWeight:900, color:s.color, lineHeight:1 }}>{s.val}</div>
                  <div style={{ fontSize:10, color:'#94a3b8', fontWeight:600, marginTop:2, textTransform:'uppercase', letterSpacing:'0.5px' }}>{t(lang, s.labelKey)}</div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      <div style={{ maxWidth:640, margin:'0 auto', padding:'24px 12px 80px', boxSizing:'border-box', width:'100%' }}>

        {/* ── AVAILABLE REQUESTS (captains only) ── */}
        {isCaptain && claims.filter(c => c.claim_status === 'pending').length > 0 && (() => {
          const pending = claims.filter(c => c.claim_status === 'pending');
          const now = new Date();
          return (
            <div style={{ marginBottom:28 }}>
              <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:14 }}>
                <div style={{ fontSize:11, fontWeight:700, letterSpacing:'1.5px', color:'#166534', textTransform:'uppercase' }}>
                  {t(lang, 'driver.availableReqs')}
                </div>
                <div style={{ background:'#22c55e', color:'#fff', fontSize:11, fontWeight:800, borderRadius:20, padding:'2px 8px', lineHeight:1.4 }}>
                  {pending.length}
                </div>
              </div>
              {claimErr && (
                <div style={{ background:'#fef2f2', border:'1px solid #fecaca', borderRadius:12, padding:'10px 14px', marginBottom:12, display:'flex', alignItems:'center', gap:10 }}>
                  <span style={{ color:'#dc2626', fontSize:14 }}>⚠️</span>
                  <span style={{ fontSize:13, fontWeight:600, color:'#dc2626', flex:1 }}>{claimErr}</span>
                  <button onClick={() => setClaimErr('')} style={{ background:'none', border:'none', color:'#dc2626', cursor:'pointer', fontSize:16, padding:'0 4px' }}>✕</button>
                </div>
              )}
              <div style={{ display:'flex', flexDirection:'column', gap:14 }}>
                {pending.map(claim => {
                  const isOverdue = claim.ready_by && new Date(claim.ready_by) < now;
                  const isClaiming = claiming === claim.request_id;
                  return (
                    <div key={claim.claim_id} style={{
                      background:'#fff', borderRadius:20,
                      boxShadow:'0 2px 12px rgba(0,0,0,0.07)',
                      border:'2px solid #bbf7d0',
                      overflow:'hidden', width:'100%', boxSizing:'border-box',
                    }}>
                      <div style={{ height:4, background:'linear-gradient(90deg,#22c55e,#16a34a,#15803d)' }}/>
                      <div style={{ padding:'18px 20px 20px' }}>
                        {/* Header */}
                        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:12 }}>
                          <div>
                            <div style={{ fontSize:17, fontWeight:800, color:'#0f172a', letterSpacing:'-0.3px' }}>{claim.food_type}</div>
                            {claim.approx_kg ? <div style={{ fontSize:13, color:'#64748b', marginTop:2 }}>~{Math.round(Number(claim.approx_kg))} {t(lang, 'driver.serves')}</div> : null}
                          </div>
                          <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:5 }}>
                            {isOverdue && (
                              <div style={{ display:'inline-flex', alignItems:'center', gap:4, background:'#fef2f2', border:'1px solid #fecaca', borderRadius:20, padding:'3px 9px' }}>
                                <div style={{ width:5, height:5, borderRadius:'50%', background:'#dc2626' }}/>
                                <span style={{ fontSize:10, fontWeight:800, color:'#dc2626' }}>OVERDUE</span>
                              </div>
                            )}
                            <div style={{ display:'inline-flex', alignItems:'center', gap:5, background:'#f0fdf4', border:'1px solid #bbf7d0', borderRadius:20, padding:'3px 10px' }}>
                              <div style={{ width:6, height:6, borderRadius:'50%', background:'#22c55e', boxShadow:'0 0 5px #22c55e' }}/>
                              <span style={{ fontSize:11, fontWeight:700, color:'#166534' }}>Available</span>
                            </div>
                          </div>
                        </div>

                        {/* Details */}
                        <div style={{ background:'#f8fafc', borderRadius:12, padding:'12px 14px', marginBottom:14, display:'flex', flexDirection:'column', gap:8 }}>
                          <DetailRow icon="👤" label={t(lang, 'driver.donor')} value={claim.donor_name} badge={claim.donor_phone} />
                          <DetailRow icon="📍" label={t(lang, 'driver.pickup')} value={claim.pickup_address} />
                          <DetailRow icon="🕐" label={t(lang, 'driver.readyBy')} value={claim.ready_by ? (() => { try { return new Date(claim.ready_by).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}); } catch { return '—'; } })() : '—'} />
                        </div>

                        {/* Claim button */}
                        <button
                          onClick={() => claimRequest(claim.request_id)}
                          disabled={isClaiming || claiming !== null}
                          style={{
                            width:'100%', padding:'13px', borderRadius:12, border:'none',
                            background: (isClaiming || claiming !== null) ? '#e2e8f0' : 'linear-gradient(135deg,#22c55e,#16a34a)',
                            color: (isClaiming || claiming !== null) ? '#94a3b8' : '#fff',
                            fontWeight:800, fontSize:15, cursor: (isClaiming || claiming !== null) ? 'not-allowed' : 'pointer',
                            boxShadow: (isClaiming || claiming !== null) ? 'none' : '0 4px 16px rgba(34,197,94,0.35)',
                            transition:'all 0.2s',
                          }}>
                          {isClaiming ? `⏳ ${t(lang, 'driver.claiming')}` : `✋ ${t(lang, 'driver.claim')}`}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {loading ? (
          <div style={{ textAlign:'center', padding:'80px 0', color:'#94a3b8' }}>
            <div style={{ fontSize:32, marginBottom:12 }}>⏳</div>
            <div style={{ fontSize:14 }}>Loading trips…</div>
          </div>
        ) : trips.length === 0 && claims.filter(c => c.claim_status === 'pending').length === 0 ? (
          <div style={{ textAlign:'center', padding:'64px 24px', background:'#fff', borderRadius:20, border:'1px solid #f1f5f9', boxShadow:'0 1px 4px rgba(0,0,0,0.05)' }}>
            <div style={{ fontSize:48, marginBottom:16 }}>🌿</div>
            <div style={{ fontSize:18, fontWeight:700, color:'#0f172a', marginBottom:8 }}>No trips yet</div>
            <div style={{ fontSize:14, color:'#94a3b8' }}>{isCaptain ? 'No available requests or active trips right now' : 'Admin will assign a pickup to you shortly'}</div>
          </div>
        ) : trips.length > 0 || claims.filter(c => c.claim_status === 'pending').length > 0 ? (
          <>
            {/* ── ADVANCE ERROR BANNER ── */}
            {advErr && (
              <div style={{ background:'#fef2f2', border:'1px solid #fecaca', borderRadius:12, padding:'12px 16px', marginBottom:16, display:'flex', alignItems:'center', gap:10 }}>
                <span style={{ color:'#dc2626', fontSize:14 }}>⚠️</span>
                <span style={{ fontSize:13, fontWeight:600, color:'#dc2626', flex:1 }}>{advErr}</span>
                <button onClick={()=>setAdvErr('')} style={{ background:'none', border:'none', color:'#dc2626', cursor:'pointer', fontSize:16, padding:'0 4px' }}>✕</button>
              </div>
            )}

            {/* ── ACTIVE TRIPS ── */}
            {activeTrips.length > 0 && (
              <div style={{ marginBottom:28 }}>
                <div style={{ fontSize:11, fontWeight:700, letterSpacing:'1.5px', color:'#C4963C', textTransform:'uppercase', marginBottom:14 }}>
                  {t(lang, 'driver.activeTrips')} · {activeTrips.length}
                </div>
                <div style={{ display:'flex', flexDirection:'column', gap:16 }}>
                  {activeTrips.map(trip => {
                    const action   = NEXT_ACTION[trip.status];
                    const stepIdx  = STEPS.findIndex(s => s.status === trip.status);
                    const sc       = TRIP_STATUS_COLOR[trip.status] || TRIP_STATUS_COLOR.assigned;
                    return (
                      <div key={trip.id} style={{
                        background:'#fff', borderRadius:20,
                        boxShadow:'0 2px 12px rgba(0,0,0,0.07)',
                        border:'1px solid #f1f5f9',
                        overflow:'hidden', width:'100%', boxSizing:'border-box',
                      }}>
                        {/* Green accent top bar */}
                        <div style={{ height:4, background:'linear-gradient(90deg,#0F3D1F,#1B5E38,#C4963C)' }}/>

                        <div style={{ padding:'18px 16px 20px' }}>
                          {/* Header row */}
                          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:16, gap:8 }}>
                            <div style={{ minWidth:0, flex:1 }}>
                              <div style={{ fontSize:17, fontWeight:800, color:'#0f172a', letterSpacing:'-0.3px', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{trip.food_type}</div>
                              {trip.approx_kg ? <div style={{ fontSize:13, color:'#64748b', marginTop:2 }}>~{Math.round(Number(trip.approx_kg))} {t(lang, 'driver.serves')}</div> : null}
                            </div>
                            <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:6, flexShrink:0 }}>
                              <div style={{ fontSize:12, fontWeight:700, color:'#C4963C', background:'#fef9ec', border:'1px solid #fde68a', borderRadius:20, padding:'3px 10px' }}>
                                RJ-{String(trip.request_id).padStart(5,'0')}
                              </div>
                              <div style={{ display:'inline-flex', alignItems:'center', gap:5, background:sc.bg, borderRadius:20, padding:'3px 10px' }}>
                                <div style={{ width:6, height:6, borderRadius:'50%', background:sc.dot, boxShadow:`0 0 5px ${sc.dot}` }}/>
                                <span style={{ fontSize:11, fontWeight:700, color:sc.text }}>{t(lang, 'status.' + trip.status, trip.status)}</span>
                              </div>
                            </div>
                          </div>

                          {/* Progress steps */}
                          <div style={{ display:'flex', gap:6, marginBottom:20 }}>
                            {STEPS.map((step, i) => {
                              const done = i < stepIdx, active = i === stepIdx;
                              return (
                                <div key={step.status} style={{ flex:1, textAlign:'center' }}>
                                  <div style={{ height:5, borderRadius:3, background: done||active ? (done?'#1B5E38':'#C4963C') : '#e2e8f0', transition:'background 0.3s' }}/>
                                  <div style={{ fontSize:9, fontWeight:600, color: done||active ? (done?'#1B5E38':'#C4963C') : '#cbd5e1', marginTop:4, textTransform:'uppercase', letterSpacing:'0.3px' }}>
                                    {step.label}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {/* Details grid */}
                          <div style={{ background:'#f8fafc', borderRadius:14, padding:'14px 16px', marginBottom:16, display:'flex', flexDirection:'column', gap:10 }}>
                            <DetailRow icon="👤" label={t(lang, 'driver.donor')} value={trip.donor_name} badge={trip.donor_phone} />
                            <DetailRow icon="📍" label={t(lang, 'driver.pickup')} value={trip.pickup_address} />
                            {trip.donor_address && <DetailRow icon="🏠" label={t(lang, 'driver.address')} value={trip.donor_address} />}
                            <DetailRow icon="🕐" label={t(lang, 'driver.readyBy')} value={trip.ready_by ? (() => { try { return new Date(trip.ready_by).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}); } catch { return '—'; } })() : '—'} />
                          </div>

                          {/* Captain: sub-driver info display */}
                          {isCaptain && trip.sub_driver_name && (
                            <div style={{ background:'#f0fdf4', border:'1px solid #bbf7d0', borderRadius:12, padding:'10px 14px', marginBottom:12, display:'flex', alignItems:'center', gap:10 }}>
                              <span style={{ fontSize:16 }}>👤</span>
                              <div style={{ flex:1, minWidth:0 }}>
                                <div style={{ fontSize:10, fontWeight:700, color:'#6B8A7A', textTransform:'uppercase', letterSpacing:'0.5px', marginBottom:1 }}>{t(lang, 'driver.subDriver')}</div>
                                <div style={{ fontSize:13, fontWeight:700, color:'#166534' }}>{trip.sub_driver_name}</div>
                              </div>
                              {trip.sub_driver_phone && (
                                <a href={`tel:${trip.sub_driver_phone}`} style={{ fontSize:12, color:'#1B5E38', fontWeight:700, background:'#fff', border:'1px solid #bbf7d0', borderRadius:8, padding:'4px 10px', textDecoration:'none', flexShrink:0 }}>
                                  📞 {trip.sub_driver_phone}
                                </a>
                              )}
                            </div>
                          )}

                          {/* Actions */}
                          <div className="trip-card-actions" style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
                            <a href={`tel:${trip.donor_phone}`} style={{
                              flex:1, minWidth:70, padding:'12px 8px', borderRadius:12, textDecoration:'none',
                              background:'#f8fafc', border:'1.5px solid #e2e8f0',
                              color:'#334155', fontSize:13, fontWeight:600,
                              display:'flex', alignItems:'center', justifyContent:'center', gap:5,
                            }}>📞 {t(lang, 'driver.call')}</a>
                            {(trip.status === 'ride_started' || trip.status === 'picked_up') && (
                              <a href={(trip.pickup_lat && trip.pickup_lng) ? `https://www.google.com/maps/dir/?api=1&destination=${trip.pickup_lat},${trip.pickup_lng}` : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(trip.pickup_address)}`} target="_blank" rel="noopener noreferrer" style={{
                                flex:1, minWidth:70, padding:'12px 8px', borderRadius:12, textDecoration:'none',
                                background:'#f0fdf4', border:'1.5px solid #bbf7d0',
                                color:'#166534', fontSize:13, fontWeight:600,
                                display:'flex', alignItems:'center', justifyContent:'center', gap:5,
                              }}>🗺 {t(lang, 'driver.navigate')}</a>
                            )}
                            {/* Captain + assigned status: show Add Sub-Driver or Share Pin */}
                            {isCaptain && trip.status === 'assigned' && !trip.sub_driver_name && (() => {
                              const matchedClaim = claims.find(c => c.trip_id === trip.id);
                              const tripId = matchedClaim?.trip_id ?? trip.id;
                              const reqId = matchedClaim?.request_id ?? 0;
                              return (
                                <button
                                  onClick={() => { setSubDriverModal({ tripId, requestId: reqId }); setSubDriverForm({ name: '', phone: '' }); setSubDriverErr(''); }}
                                  style={{
                                    flex:2, minWidth:140, padding:'12px', borderRadius:12, border:'none',
                                    background:'linear-gradient(135deg,#f97316,#fb923c)',
                                    color:'#fff', fontWeight:800, fontSize:14, cursor:'pointer',
                                    boxShadow:'0 4px 16px rgba(249,115,22,0.35)',
                                    display:'flex', alignItems:'center', justifyContent:'center', gap:6,
                                  }}>
                                  👤 {t(lang, 'driver.addSubDriver')}
                                </button>
                              );
                            })()}
                            {isCaptain && trip.sub_driver_name && (() => {
                              const mapsUrl = (trip.pickup_lat && trip.pickup_lng)
                                ? `https://www.google.com/maps?q=${trip.pickup_lat},${trip.pickup_lng}`
                                : `https://www.google.com/maps?q=${encodeURIComponent(trip.pickup_address)}`;
                              const shareText = `Pickup location: ${trip.pickup_address}\n${mapsUrl}`;
                              const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
                              return (
                                <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" style={{
                                  flex:1, minWidth:80, padding:'12px 8px', borderRadius:12, textDecoration:'none',
                                  background:'#25D366', border:'none',
                                  color:'#fff', fontSize:13, fontWeight:700,
                                  display:'flex', alignItems:'center', justifyContent:'center', gap:5,
                                }}>📍 {t(lang, 'driver.sharePin')}</a>
                              );
                            })()}
                            {action && !(isCaptain && trip.status === 'assigned' && !trip.sub_driver_name) && (
                              <button onClick={()=>advanceTrip(trip)} disabled={advancing===trip.id} style={{
                                flex:2, minWidth:120, padding:'12px', borderRadius:12, border:'none',
                                background: advancing===trip.id ? '#e2e8f0' : `linear-gradient(135deg,${action.color},${action.color}dd)`,
                                color: advancing===trip.id ? '#94a3b8' : '#fff',
                                fontWeight:800, fontSize:14, cursor: advancing===trip.id ? 'not-allowed' : 'pointer',
                                boxShadow: advancing===trip.id ? 'none' : `0 4px 16px ${action.color}40`,
                                transition:'all 0.2s',
                              }}>{advancing===trip.id ? '…' : t(lang, action.labelKey)}</button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ── COMPLETED TRIPS ── */}
            {completedTrips.length > 0 && (
              <div>
                <div style={{ fontSize:11, fontWeight:700, letterSpacing:'1.5px', color:'#94a3b8', textTransform:'uppercase', marginBottom:14 }}>
                  {t(lang, 'driver.completedTrips')} · {completedTrips.length}
                </div>
                <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
                  {completedTrips.map(trip => {
                    const sc = TRIP_STATUS_COLOR[trip.status] || TRIP_STATUS_COLOR.delivered;
                    return (
                      <div key={trip.id} style={{
                        background:'#fff', borderRadius:16,
                        border:'1px solid #f1f5f9', borderLeft:'4px solid #22c55e',
                        padding:'18px 16px',
                        boxShadow:'0 1px 4px rgba(0,0,0,0.04)',
                        overflow:'hidden', width:'100%', boxSizing:'border-box',
                      }}>
                        {/* Top */}
                        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:12, gap:8 }}>
                          <div style={{ minWidth:0, flex:1 }}>
                            <div style={{ fontSize:16, fontWeight:700, color:'#0f172a', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{trip.food_type}</div>
                            {trip.approx_kg ? <div style={{ fontSize:12, color:'#94a3b8', marginTop:1 }}>~{Math.round(Number(trip.approx_kg))} {t(lang, 'driver.serves')}</div> : null}
                          </div>
                          <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:5, flexShrink:0 }}>
                            <span style={{ fontSize:11, fontWeight:700, color:'#C4963C', background:'#fef9ec', border:'1px solid #fde68a', borderRadius:20, padding:'2px 9px' }}>
                              RJ-{String(trip.request_id).padStart(5,'0')}
                            </span>
                            <div style={{ display:'inline-flex', alignItems:'center', gap:4, background:sc.bg, borderRadius:20, padding:'2px 9px' }}>
                              <div style={{ width:5, height:5, borderRadius:'50%', background:sc.dot }}/>
                              <span style={{ fontSize:10, fontWeight:700, color:sc.text }}>{t(lang, 'status.' + trip.status, trip.status)}</span>
                            </div>
                          </div>
                        </div>
                        {/* Details */}
                        <div style={{ display:'flex', flexDirection:'column', gap:7 }}>
                          <DetailRow icon="👤" label={t(lang, 'driver.donor')} value={trip.donor_name} badge={trip.donor_phone} muted />
                          <DetailRow icon="📍" label={t(lang, 'driver.pickup')} value={trip.pickup_address} muted />
                          {trip.donor_address && <DetailRow icon="🏠" label={t(lang, 'driver.address')} value={trip.donor_address} muted />}
                          <DetailRow icon="🕐" label={t(lang, 'driver.readyBy')} value={trip.ready_by ? (() => { try { return new Date(trip.ready_by).toLocaleString('en-IN',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}); } catch { return '—'; } })() : '—'} muted />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>

      {/* ── DELIVERY PHOTO MODAL ── */}
      {deliveryModal && (
        <div style={{
          position:'fixed', inset:0, background:'rgba(0,0,0,0.85)', backdropFilter:'blur(12px)',
          display:'flex', alignItems:'flex-end', justifyContent:'center', zIndex:200,
        }} onClick={()=>setDeliveryModal(null)}>
          <div onClick={e=>e.stopPropagation()} style={{
            background:'#fff', borderRadius:'24px 24px 0 0', padding:'28px 24px 40px',
            width:'100%', maxWidth:520,
          }}>
            <div style={{ width:40, height:4, background:'#e2e8f0', borderRadius:2, margin:'0 auto 24px' }}/>
            <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:20 }}>
              <div style={{ width:44, height:44, borderRadius:12, background:'#f0fdf4', border:'1px solid #bbf7d0', display:'flex', alignItems:'center', justifyContent:'center', fontSize:20, flexShrink:0 }}>✅</div>
              <div>
                <div style={{ fontWeight:800, fontSize:17, color:'#0f172a' }}>{t(lang, 'driver.deliveryPhotoTitle')}</div>
                <div style={{ fontSize:13, color:'#64748b', marginTop:2 }}>{deliveryModal.food_type} · {deliveryModal.donor_name}</div>
              </div>
            </div>
            <div style={{ fontSize:13, color:'#64748b', lineHeight:1.6, marginBottom:16 }}>
              Take up to 3 photos at the delivery location to confirm the food reached its destination.
            </div>
            <input ref={deliveryFileRef} type="file" accept="image/*" capture="environment" style={{ display:'none' }}
              onChange={e=>{ handleDeliveryPhoto(e.target.files?.[0]??null); if(deliveryFileRef.current) deliveryFileRef.current.value=''; }} />

            {/* Photo previews grid */}
            {deliveryPreviews.length > 0 && (
              <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:8, marginBottom:14 }}>
                {deliveryPreviews.map((src, idx) => (
                  <div key={idx} style={{ position:'relative', borderRadius:12, overflow:'hidden', border:'2px solid #bbf7d0', aspectRatio:'1' }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt={`Delivery ${idx+1}`} style={{ width:'100%', height:'100%', objectFit:'cover', display:'block' }}/>
                    <button onClick={()=>removeDeliveryPhoto(idx)} style={{
                      position:'absolute', top:4, right:4,
                      background:'rgba(0,0,0,0.6)', border:'none', color:'#fff',
                      borderRadius:6, padding:'3px 7px', fontSize:11, cursor:'pointer', fontWeight:700,
                    }}>✕</button>
                  </div>
                ))}
              </div>
            )}

            {/* Add photo buttons — show if < 3 photos */}
            {deliveryPhotos.length < 3 && (
              <div style={{ display:'flex', gap:10, marginBottom:16 }}>
                <button onClick={()=>{ if(deliveryFileRef.current){ deliveryFileRef.current.setAttribute('capture','environment'); deliveryFileRef.current.click(); }}} style={{
                  flex:1, padding:'14px 12px', borderRadius:14, border:'2px dashed #bbf7d0',
                  background:'#f0fdf4', color:'#166534', fontSize:13, fontWeight:700, cursor:'pointer',
                  display:'flex', flexDirection:'column', alignItems:'center', gap:6,
                }}>
                  <span style={{ fontSize:24 }}>📸</span>
                  {deliveryPhotos.length === 0 ? 'Take Photo' : 'Add Photo'}
                </button>
                <button onClick={()=>{ if(deliveryFileRef.current){ deliveryFileRef.current.removeAttribute('capture'); deliveryFileRef.current.click(); }}} style={{
                  flex:1, padding:'14px 12px', borderRadius:14, border:'2px dashed #e2e8f0',
                  background:'#f8fafc', color:'#64748b', fontSize:13, fontWeight:600, cursor:'pointer',
                  display:'flex', flexDirection:'column', alignItems:'center', gap:6,
                }}>
                  <span style={{ fontSize:24 }}>🖼️</span>Gallery
                </button>
              </div>
            )}
            {deliveryPhotos.length > 0 && (
              <div style={{ background:'#f0fdf4', borderRadius:10, padding:'8px 14px', display:'flex', alignItems:'center', gap:6, marginBottom:16 }}>
                <span style={{ color:'#22c55e', fontSize:14 }}>✓</span>
                <span style={{ color:'#166534', fontSize:12, fontWeight:600 }}>{deliveryPhotos.length} photo{deliveryPhotos.length>1?'s':''} ready · {3-deliveryPhotos.length} more allowed</span>
              </div>
            )}

            {deliveryErr && <div style={{ background:'#fef2f2', border:'1px solid #fecaca', borderRadius:10, padding:'10px 14px', color:'#dc2626', fontSize:13, marginBottom:16 }}>⚠️ {deliveryErr}</div>}
            <div style={{ display:'flex', gap:10 }}>
              <button onClick={()=>{ setDeliveryModal(null); setDeliveryPhotos([]); setDeliveryPreviews([]); }} style={{
                flex:1, padding:'14px', borderRadius:12, border:'1.5px solid #e2e8f0',
                background:'#fff', color:'#64748b', fontSize:14, fontWeight:600, cursor:'pointer',
              }}>Cancel</button>
              <button onClick={submitDelivery} disabled={advancing===deliveryModal.id} style={{
                flex:2, padding:'14px', borderRadius:12, border:'none',
                background: deliveryPhotos.length > 0 ? 'linear-gradient(135deg,#22c55e,#16a34a)' : '#f1f5f9',
                color: deliveryPhotos.length > 0 ? '#fff' : '#94a3b8',
                fontSize:14, fontWeight:800, cursor: deliveryPhotos.length > 0 ? 'pointer' : 'not-allowed',
                boxShadow: deliveryPhotos.length > 0 ? '0 4px 20px rgba(34,197,94,0.35)' : 'none',
                transition:'all 0.2s',
              }}>
                {advancing===deliveryModal.id ? '…' : `✅ ${t(lang, 'driver.confirmDelivery')}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── PICKUP PHOTO MODAL ── */}
      {pickupModal && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(12px)',
          display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 200,
          padding: '0',
        }} onClick={() => { setPickupModal(null); }}>
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: '#1a1f2e', borderRadius: '24px 24px 0 0', padding: '28px 24px 40px',
              width: '100%', maxWidth: 520,
              border: '1px solid rgba(255,255,255,0.08)',
            }}>
            {/* Handle bar */}
            <div style={{ width: 40, height: 4, background: 'rgba(255,255,255,0.15)', borderRadius: 2, margin: '0 auto 24px' }} />

            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
              <div style={{ width: 44, height: 44, borderRadius: 12, background: 'rgba(6,182,212,0.15)', border: '1px solid rgba(6,182,212,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>📦</div>
              <div>
                <div style={{ color: '#fff', fontWeight: 800, fontSize: 17 }}>{t(lang, 'driver.pickupPhotoTitle')}</div>
                <div style={{ color: 'rgba(255,255,255,0.45)', fontSize: 13, marginTop: 2 }}>{pickupModal.food_type} · {pickupModal.donor_name}</div>
              </div>
            </div>

            <div style={{ color: 'rgba(255,255,255,0.55)', fontSize: 13, lineHeight: 1.6, marginBottom: 20 }}>
              Take a clear photo of the food you&apos;re collecting. This confirms pickup and is visible to the admin.
            </div>

            {/* Hidden file input */}
            <input
              ref={pickupFileRef} type="file" accept="image/*" capture="environment"
              style={{ display: 'none' }}
              onChange={e => handlePickupPhoto(e.target.files?.[0] ?? null)}
            />

            {/* Photo area */}
            {!pickupPreview ? (
              <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
                <button
                  onClick={() => pickupFileRef.current?.click()}
                  style={{
                    flex: 1, padding: '16px 12px', borderRadius: 14, border: '2px dashed rgba(6,182,212,0.4)',
                    background: 'rgba(6,182,212,0.06)', color: '#06b6d4',
                    fontSize: 14, fontWeight: 700, cursor: 'pointer',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                  }}>
                  <span style={{ fontSize: 28 }}>📸</span>
                  Take Photo
                </button>
                <button
                  onClick={() => { if (pickupFileRef.current) { pickupFileRef.current.removeAttribute('capture'); pickupFileRef.current.click(); } }}
                  style={{
                    flex: 1, padding: '16px 12px', borderRadius: 14, border: '2px dashed rgba(255,255,255,0.12)',
                    background: 'rgba(255,255,255,0.03)', color: 'rgba(255,255,255,0.5)',
                    fontSize: 14, fontWeight: 600, cursor: 'pointer',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                  }}>
                  <span style={{ fontSize: 28 }}>🖼️</span>
                  Choose File
                </button>
              </div>
            ) : (
              <div style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', marginBottom: 20, border: '2px solid rgba(6,182,212,0.4)' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={pickupPreview} alt="Pickup" style={{ width: '100%', maxHeight: 240, objectFit: 'cover', display: 'block' }} />
                <div style={{ position: 'absolute', top: 8, right: 8, display: 'flex', gap: 6 }}>
                  <button onClick={() => { setPickupPhoto(null); setPickupPreview(null); }} style={{
                    background: 'rgba(0,0,0,0.65)', border: 'none', color: '#fff', borderRadius: 8,
                    padding: '5px 10px', fontSize: 12, cursor: 'pointer', fontWeight: 600,
                  }}>Retake</button>
                </div>
                <div style={{ background: 'rgba(6,182,212,0.15)', padding: '8px 14px', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ color: '#06b6d4', fontSize: 14 }}>✓</span>
                  <span style={{ color: '#06b6d4', fontSize: 12, fontWeight: 600 }}>Photo ready</span>
                </div>
              </div>
            )}

            {pickupErr && (
              <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 10, padding: '10px 14px', color: '#fca5a5', fontSize: 13, marginBottom: 16 }}>
                ⚠️ {pickupErr}
              </div>
            )}

            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => setPickupModal(null)} style={{
                flex: 1, padding: '14px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.1)',
                background: 'rgba(255,255,255,0.05)', color: 'rgba(255,255,255,0.5)',
                fontSize: 14, fontWeight: 600, cursor: 'pointer',
              }}>Cancel</button>
              <button
                onClick={submitPickup}
                disabled={advancing === pickupModal.id}
                style={{
                  flex: 2, padding: '14px', borderRadius: 12, border: 'none',
                  background: pickupPhoto ? 'linear-gradient(135deg,#06b6d4,#0891b2)' : 'rgba(255,255,255,0.08)',
                  color: pickupPhoto ? '#fff' : 'rgba(255,255,255,0.3)',
                  fontSize: 14, fontWeight: 800, cursor: pickupPhoto ? 'pointer' : 'not-allowed',
                  boxShadow: pickupPhoto ? '0 4px 20px rgba(6,182,212,0.35)' : 'none',
                  transition: 'all 0.2s',
                }}>
                {advancing === pickupModal.id ? '…' : `📦 ${t(lang, 'driver.confirmPickup')}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── SUB-DRIVER MODAL ── */}
      {subDriverModal && (
        <div style={{
          position:'fixed', inset:0, background:'rgba(15,23,42,0.65)', backdropFilter:'blur(12px)',
          display:'flex', alignItems:'flex-end', justifyContent:'center', zIndex:200,
        }} onClick={() => { setSubDriverModal(null); setSubDriverErr(''); }}>
          <div onClick={e => e.stopPropagation()} style={{
            background:'#fff', borderRadius:'24px 24px 0 0', padding:'28px 24px 40px',
            width:'100%', maxWidth:520,
            border:'1px solid #e2e8f0',
          }}>
            <div style={{ width:40, height:4, background:'#e2e8f0', borderRadius:2, margin:'0 auto 24px' }}/>
            <div style={{ display:'flex', alignItems:'center', gap:12, marginBottom:24 }}>
              <div style={{ width:44, height:44, borderRadius:12, background:'#fff7ed', border:'1px solid #fed7aa', display:'flex', alignItems:'center', justifyContent:'center', fontSize:20, flexShrink:0 }}>👤</div>
              <div>
                <div style={{ fontWeight:800, fontSize:17, color:'#0f172a' }}>{t(lang, 'driver.subDriverTitle')}</div>
                <div style={{ fontSize:13, color:'#64748b', marginTop:2 }}>Required before starting the ride</div>
              </div>
            </div>

            <div style={{ marginBottom:16 }}>
              <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#64748b', letterSpacing:'0.5px', textTransform:'uppercase', marginBottom:7 }}>{t(lang, 'driver.subDriverName')}</label>
              <input
                type="text" required placeholder="Full name"
                value={subDriverForm.name} onChange={e => setSubDriverForm(f => ({ ...f, name: e.target.value }))}
                style={{
                  width:'100%', padding:'12px 14px', boxSizing:'border-box',
                  border:'1.5px solid #e2e8f0', borderRadius:12,
                  fontSize:14, fontFamily:'inherit', color:'#0f172a',
                  background:'#fff', outline:'none',
                }}
                onFocus={e => { e.target.style.borderColor='#f97316'; e.target.style.boxShadow='0 0 0 3px rgba(249,115,22,0.1)'; }}
                onBlur={e => { e.target.style.borderColor='#e2e8f0'; e.target.style.boxShadow='none'; }}
              />
            </div>

            <div style={{ marginBottom:20 }}>
              <label style={{ display:'block', fontSize:11, fontWeight:700, color:'#64748b', letterSpacing:'0.5px', textTransform:'uppercase', marginBottom:7 }}>{t(lang, 'driver.subDriverPhone')}</label>
              <input
                type="tel" required placeholder="10-digit mobile"
                value={subDriverForm.phone} onChange={e => setSubDriverForm(f => ({ ...f, phone: e.target.value }))}
                style={{
                  width:'100%', padding:'12px 14px', boxSizing:'border-box',
                  border:'1.5px solid #e2e8f0', borderRadius:12,
                  fontSize:14, fontFamily:'inherit', color:'#0f172a',
                  background:'#fff', outline:'none',
                }}
                onFocus={e => { e.target.style.borderColor='#f97316'; e.target.style.boxShadow='0 0 0 3px rgba(249,115,22,0.1)'; }}
                onBlur={e => { e.target.style.borderColor='#e2e8f0'; e.target.style.boxShadow='none'; }}
              />
            </div>

            {subDriverErr && (
              <div style={{ background:'#fef2f2', border:'1px solid #fecaca', borderRadius:10, padding:'10px 14px', color:'#dc2626', fontSize:13, marginBottom:16 }}>
                ⚠️ {subDriverErr}
              </div>
            )}

            <div style={{ display:'flex', gap:10 }}>
              <button onClick={() => { setSubDriverModal(null); setSubDriverErr(''); }} style={{
                flex:1, padding:'14px', borderRadius:12, border:'1.5px solid #e2e8f0',
                background:'#fff', color:'#64748b', fontSize:14, fontWeight:600, cursor:'pointer',
              }}>Cancel</button>
              <button
                onClick={saveSubDriver}
                disabled={subDriverSaving || !subDriverForm.name.trim() || !subDriverForm.phone.trim()}
                style={{
                  flex:2, padding:'14px', borderRadius:12, border:'none',
                  background: (subDriverForm.name.trim() && subDriverForm.phone.trim()) ? 'linear-gradient(135deg,#f97316,#fb923c)' : '#f1f5f9',
                  color: (subDriverForm.name.trim() && subDriverForm.phone.trim()) ? '#fff' : '#94a3b8',
                  fontSize:14, fontWeight:800,
                  cursor: (subDriverForm.name.trim() && subDriverForm.phone.trim()) ? 'pointer' : 'not-allowed',
                  boxShadow: (subDriverForm.name.trim() && subDriverForm.phone.trim()) ? '0 4px 20px rgba(249,115,22,0.35)' : 'none',
                  transition:'all 0.2s',
                }}>
                {subDriverSaving ? '…' : `👤 ${t(lang, 'driver.saveSubDriver')}`}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

function DetailRow({ icon, label, value, badge, muted }: {
  icon: string; label: string; value: string; badge?: string; muted?: boolean;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
      <span style={{ fontSize: 14, flexShrink: 0, marginTop: 1 }}>{icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 10, fontWeight: 700, color: muted ? '#b0bec5' : '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 1 }}>{label}</div>
        <div style={{ fontSize: 13, color: muted ? '#64748b' : '#1e293b', fontWeight: 500, wordBreak: 'break-word' }}>{value}</div>
      </div>
      {badge && (
        <a href={`tel:${badge}`} style={{
          flexShrink: 0, fontSize: 11, fontWeight: 700,
          color: muted ? '#64748b' : '#1B5E38',
          background: muted ? '#f1f5f9' : '#f0fdf4',
          border: `1px solid ${muted ? '#e2e8f0' : '#bbf7d0'}`,
          borderRadius: 20, padding: '2px 8px',
          textDecoration: 'none',
        }}>{badge}</a>
      )}
    </div>
  );
}
