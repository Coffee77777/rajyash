'use client';
import { useState, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useLang } from '../../contexts/LanguageContext';
import { t } from '../../lib/translations';
import LanguageSelector from '../../components/LanguageSelector';

const API = 'https://slipms.com/rajyash-api';

export default function GivePage() {
  const { lang } = useLang();
  const [minReadyBy] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return new Date(Date.now() + 60000).toISOString().slice(0, 16);
  });
  const [step, setStep] = useState<'form' | 'success'>('form');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [trackingId, setTrackingId] = useState('');
  const [form, setForm] = useState({
    donor_name: '', donor_phone: '', donor_address: '',
    approx_kg: '', ready_by: '', pickup_address: '',
  });
  const [foodCount, setFoodCount] = useState<number>(1);
  const [foodItems, setFoodItems] = useState<string[]>(['']);
  const [photos, setPhotos] = useState<File[]>([]);
  const [photoPreviews, setPhotoPreviews] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  // GPS / location state
  const [donorSuggestion, setDonorSuggestion] = useState<{name:string;address:string}|null>(null);

  // N — look up returning donor from localStorage on phone blur
  function lookupDonor(phone: string) {
    const digits = phone.replace(/\D/g,'');
    if (digits.length < 7) return;
    try {
      const saved = localStorage.getItem(`rj_donor_${digits}`);
      if (saved) {
        const data = JSON.parse(saved) as {name:string;address:string};
        if (data.name) setDonorSuggestion(data);
      }
    } catch {}
  }

  function applyDonorSuggestion() {
    if (!donorSuggestion) return;
    setForm(f => ({
      ...f,
      donor_name: donorSuggestion.name,
      ...(donorSuggestion.address ? { donor_address: donorSuggestion.address } : {}),
    }));
    setDonorSuggestion(null);
  }

  const [gpsLoading, setGpsLoading]   = useState(false);
  const [gpsConfirmed, setGpsConfirmed] = useState(false);
  const [gpsError, setGpsError]       = useState('');
  const [pinLat, setPinLat]           = useState<number | null>(null);
  const [pinLng, setPinLng]           = useState<number | null>(null);

  const detectLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsError('GPS not available on this device. Please type the address.');
      return;
    }
    setGpsLoading(true);
    setGpsError('');
    setGpsConfirmed(false);
    navigator.geolocation.getCurrentPosition(
      async pos => {
        const { latitude: lat, longitude: lng } = pos.coords;
        setPinLat(lat);
        setPinLng(lng);
        // Reverse geocode via Nominatim — only fill address if field is empty
        try {
          const r = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
            { headers: { 'Accept-Language': 'en' } }
          );
          const d = await r.json();
          const a = d.address || {};
          const parts = [
            a.road || a.pedestrian || a.footway || a.amenity,
            a.neighbourhood || a.quarter,
            a.suburb || a.city_district,
            a.city || a.town || a.village,
            a.state,
          ].filter(Boolean);
          const addr = parts.join(', ') || d.display_name || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
          // Only auto-fill if the pickup address field is empty — never overwrite what the donor typed
          setForm(f => ({ ...f, pickup_address: f.pickup_address.trim() ? f.pickup_address : addr }));
          setGpsConfirmed(true);
        } catch {
          setForm(f => ({ ...f, pickup_address: f.pickup_address.trim() ? f.pickup_address : `${lat.toFixed(5)}, ${lng.toFixed(5)}` }));
          setGpsConfirmed(true);
        }
        setGpsLoading(false);
      },
      err => {
        setGpsLoading(false);
        if (err.code === 1) setGpsError('Location permission denied. Please allow location access and try again.');
        else setGpsError('Could not get your location. Please type the address manually.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, []);

  function handleFoodCountChange(n: number) {
    setFoodCount(n);
    setFoodItems(prev => {
      const next = [...prev];
      while (next.length < n) next.push('');
      return next.slice(0, n);
    });
  }

  function set(k: string, v: string) { setForm(f => ({ ...f, [k]: v })); }

  function handlePhotos(files: FileList | null) {
    if (!files || files.length === 0) return;
    const newFiles = Array.from(files).filter(f => f.size <= 10 * 1024 * 1024);
    const combined = [...photos, ...newFiles];
    if (combined.length > 3) { alert('Maximum 3 photos allowed'); return; }
    setPhotos(combined);
    const newPreviews: string[] = [];
    let loaded = 0;
    newFiles.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        newPreviews.push(e.target?.result as string);
        loaded++;
        if (loaded === newFiles.length) {
          setPhotoPreviews(prev => [...prev, ...newPreviews]);
        }
      };
      reader.readAsDataURL(file);
    });
  }

  function removePhoto(idx: number) {
    setPhotos(p => p.filter((_, i) => i !== idx));
    setPhotoPreviews(p => p.filter((_, i) => i !== idx));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setGpsError('');
    if (photos.length === 0) { setError(t(lang, 'give.error.photos')); return; }
    setLoading(true);
    try {
      const foodTypeStr = foodItems.filter(Boolean).join(', ') || 'Not specified';
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => v && fd.append(k, v));
      fd.append('food_type', foodTypeStr);
      fd.append('food_count', String(foodCount));
      fd.append('food_items', JSON.stringify(foodItems.filter(Boolean)));
      if (pinLat !== null) fd.append('pickup_lat', String(pinLat));
      if (pinLng !== null) fd.append('pickup_lng', String(pinLng));
      photos.forEach(p => fd.append('photos[]', p));
      const res = await fetch(`${API}/requests.php`, { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || data.error) { setError(data.error || 'Something went wrong. Please try again.'); return; }
      setTrackingId(data.tracking_id || 'RJ-' + String(data.id).padStart(5, '0'));
      // Save donor info for quick-fill on return visits
      if (form.donor_phone && form.donor_name) {
        try {
          localStorage.setItem(`rj_donor_${form.donor_phone.replace(/\D/g,'')}`, JSON.stringify({ name: form.donor_name, address: form.donor_address || '' }));
        } catch {}
      }
      setStep('success');
    } catch { setError('Network error. Please check your connection.'); }
    finally { setLoading(false); }
  }

  const inputStyle = {
    width: '100%', padding: '13px 16px',
    border: '1.5px solid #e0ebe5', borderRadius: 12,
    fontSize: 15, fontFamily: 'inherit', color: '#0F3D1F',
    background: '#FDFBF7', outline: 'none',
    transition: 'border-color 0.2s, box-shadow 0.2s',
  };

  if (step === 'success') {
    const trackUrl = `https://rajyash.vercel.app/track?id=${trackingId}`;
    const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(trackUrl)}`;
    function resetForm() {
      setStep('form');
      setForm({ donor_name:'', donor_phone:'', donor_address:'', approx_kg:'', ready_by:'', pickup_address:'' });
      setFoodCount(1); setFoodItems(['']);
      setPhotos([]); setPhotoPreviews([]);
      setPinLat(null); setPinLng(null); setGpsConfirmed(false);
      setDonorSuggestion(null);
    }
    return (
      <div style={{ minHeight:'100vh', background:'linear-gradient(160deg,#0F3D1F 0%,#1B5E38 100%)', display:'flex', alignItems:'center', justifyContent:'center', padding:24 }}>
        <div style={{ background:'#fff', borderRadius:28, maxWidth:460, width:'100%', overflow:'hidden', boxShadow:'0 40px 120px rgba(0,0,0,0.4)' }}>
          {/* Header stripe */}
          <div style={{ background:'linear-gradient(135deg,#0F3D1F,#1B5E38)', padding:'32px 40px', textAlign:'center' }}>
            <div style={{ width:60, height:60, borderRadius:'50%', background:'rgba(255,255,255,0.15)', display:'flex', alignItems:'center', justifyContent:'center', margin:'0 auto 14px', fontSize:26 }}>✅</div>
            <h2 style={{ fontSize:22, fontWeight:900, color:'#fff', margin:'0 0 5px', letterSpacing:'-0.5px' }}>Request Submitted!</h2>
            <p style={{ color:'rgba(255,255,255,0.6)', fontSize:13, margin:0 }}>Our team will assign a driver shortly</p>
          </div>

          <div style={{ padding:'28px 32px' }}>
            {/* Tracking ID */}
            <div style={{ background:'#FDFBF7', border:'2px dashed #C4963C', borderRadius:14, padding:'16px 20px', marginBottom:24, textAlign:'center' }}>
              <div style={{ fontSize:10, fontWeight:700, color:'#C4963C', letterSpacing:'1.5px', marginBottom:5, textTransform:'uppercase' }}>Your Tracking ID</div>
              <div style={{ fontSize:32, fontWeight:900, color:'#0F3D1F', letterSpacing:'-1px' }}>{trackingId}</div>
            </div>

            {/* QR Code */}
            <div style={{ textAlign:'center', marginBottom:22 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qrUrl} alt="QR Code" width={150} height={150} style={{ borderRadius:12, border:'3px solid #f0ebe5' }} />
              <div style={{ fontSize:11, color:'#94a3b8', marginTop:7 }}>Scan to track your donation live</div>
            </div>

            {/* Meta info */}
            <div style={{ background:'#f8fafc', borderRadius:10, padding:'12px 14px', marginBottom:22, display:'flex', flexDirection:'column', gap:8 }}>
              <div style={{ display:'flex', justifyContent:'space-between', fontSize:12, color:'#64748b' }}>
                <span style={{ fontWeight:600 }}>Date</span>
                <span>{new Date().toLocaleDateString('en-IN',{day:'numeric',month:'long',year:'numeric'})}</span>
              </div>
              <div style={{ display:'flex', justifyContent:'space-between', fontSize:12, color:'#64748b' }}>
                <span style={{ fontWeight:600 }}>Status</span>
                <span style={{ color:'#f59e0b', fontWeight:700 }}>Under Review</span>
              </div>
            </div>

            {/* Actions */}
            <div style={{ display:'flex', flexDirection:'column', gap:9 }}>
              <Link href={`/track?id=${trackingId}`} style={{ display:'block', padding:'13px', borderRadius:12, background:'linear-gradient(135deg,#0F3D1F,#1B5E38)', color:'#fff', fontWeight:700, fontSize:14, textDecoration:'none', textAlign:'center', boxShadow:'0 4px 16px rgba(10,46,30,0.25)' }}>
                Track My Donation →
              </Link>
              <button onClick={() => {
                if (typeof navigator !== 'undefined' && navigator.share) {
                  navigator.share({ title:'Rajyash Donation', text:`My food donation ${trackingId} is under review!`, url: trackUrl }).catch(()=>{});
                } else {
                  navigator.clipboard.writeText(trackUrl).catch(()=>{});
                  alert('Link copied!');
                }
              }} style={{ padding:'11px', borderRadius:12, border:'1.5px solid #e0ebe5', background:'#fff', color:'#0F3D1F', fontSize:13, fontWeight:600, cursor:'pointer' }}>
                📤 Share
              </button>
              <div style={{ display:'flex', gap:8 }}>
                <Link href="/" style={{ flex:1, padding:'11px', borderRadius:12, border:'1.5px solid #e0ebe5', background:'transparent', color:'#64748b', fontSize:13, fontWeight:500, textDecoration:'none', textAlign:'center', display:'inline-block' }}>
                  ← Home
                </Link>
                <button onClick={resetForm} style={{ flex:1, padding:'11px', borderRadius:12, border:'1.5px solid #e0ebe5', background:'transparent', color:'#64748b', fontSize:13, fontWeight:500, cursor:'pointer' }}>
                  Submit Another
                </button>
              </div>
            </div>
          </div>

          <div style={{ background:'#f8fafc', borderTop:'1px solid #f0ebe5', padding:'12px 32px', textAlign:'center' }}>
            <div style={{ fontSize:11, color:'#94a3b8' }}>Rajyash Foundation · Food Rescue Platform</div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="give-outer" style={{ minHeight: '100vh', background: '#0F3D1F', padding: '80px 24px 60px' }}>
      <style>{`
        @media (max-width: 520px) {
          .give-outer { padding: 36px 16px 48px !important; }
          .give-form  { padding: 28px 20px !important; border-radius: 18px !important; }
          .give-name-phone-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>
      {/* Back nav */}
      <div style={{ maxWidth: 600, margin: '0 auto 32px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Link href="/" style={{ color: 'rgba(255,255,255,0.55)', fontSize: 14, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
          onMouseEnter={e => (e.currentTarget.style.color='#fff')}
          onMouseLeave={e => (e.currentTarget.style.color='rgba(255,255,255,0.55)')}>
          ← Back to Home
        </Link>
        <LanguageSelector light={true} />
      </div>

      <div style={{ maxWidth: 600, margin: '0 auto' }}>
        {/* Header */}
        <div style={{ marginBottom: 40 }}>
          <div style={{ display: 'inline-block', background: 'rgba(245,151,19,0.12)', border: '1px solid rgba(245,151,19,0.3)', borderRadius: 50, padding: '5px 14px', marginBottom: 18 }}>
            <span style={{ color: '#C4963C', fontSize: 12, fontWeight: 700, letterSpacing: '0.5px' }}>DONATE SURPLUS FOOD</span>
          </div>
          <h1 style={{ fontSize: 'clamp(32px,5vw,48px)', fontWeight: 900, color: '#fff', lineHeight: 1.05, letterSpacing: '-1.5px', marginBottom: 14 }}>
            Your surplus food.<br />Someone&apos;s full plate.
          </h1>
          <p style={{ color: 'rgba(255,255,255,0.55)', fontSize: 16, lineHeight: 1.6 }}>No registration needed. Fill this form and we&apos;ll handle the rest.</p>
        </div>

        {/* Form card */}
        <form onSubmit={submit} className="give-form" style={{ background: '#fff', borderRadius: 24, padding: '40px 36px', boxShadow: '0 24px 80px rgba(0,0,0,0.3)' }}>

          {/* ── YOUR INFORMATION ── */}
          <div style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '1.5px', color: '#C4963C', marginBottom: 18, textTransform: 'uppercase' }}>Your Information</div>
            <div className="give-name-phone-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#1B5E38', marginBottom: 6 }}>Full Name / Organisation *</label>
                <input required value={form.donor_name} onChange={e => set('donor_name', e.target.value)}
                  placeholder="e.g. Grand Bhagwati Hotel" style={inputStyle}
                  onFocus={e => { e.target.style.borderColor='#0F3D1F'; e.target.style.boxShadow='0 0 0 3px rgba(10,46,30,0.08)'; }}
                  onBlur={e => { e.target.style.borderColor='#e0ebe5'; e.target.style.boxShadow='none'; }} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#1B5E38', marginBottom: 6 }}>Phone Number *</label>
                <input required type="tel" value={form.donor_phone} onChange={e => set('donor_phone', e.target.value)}
                  placeholder="+91 XXXXXXXXXX" style={inputStyle}
                  onFocus={e => { e.target.style.borderColor='#0F3D1F'; e.target.style.boxShadow='0 0 0 3px rgba(10,46,30,0.08)'; }}
                  onBlur={e => { e.target.style.borderColor='#e0ebe5'; e.target.style.boxShadow='none'; lookupDonor(e.target.value); }} />
              </div>
            </div>
            {/* N — returning donor quick-fill banner */}
            {donorSuggestion && (
              <div style={{ background:'#f0fdf4', border:'1.5px solid #86efac', borderRadius:12, padding:'12px 16px', marginBottom:14, display:'flex', alignItems:'center', gap:12 }}>
                <span style={{ fontSize:18 }}>👋</span>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:12, fontWeight:700, color:'#166534', marginBottom:1 }}>Welcome back, {donorSuggestion.name}!</div>
                  <div style={{ fontSize:11, color:'#6B8A7A' }}>Tap to auto-fill your name and address.</div>
                </div>
                <button type="button" onClick={applyDonorSuggestion} style={{ padding:'7px 14px', borderRadius:8, background:'#22c55e', border:'none', color:'#fff', fontSize:12, fontWeight:700, cursor:'pointer' }}>Fill In</button>
                <button type="button" onClick={()=>setDonorSuggestion(null)} style={{ background:'none', border:'none', color:'#86efac', cursor:'pointer', fontSize:16, padding:'0 4px' }}>✕</button>
              </div>
            )}

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#1B5E38', marginBottom: 6 }}>Your Address *</label>
              <input required value={form.donor_address} onChange={e => set('donor_address', e.target.value)}
                placeholder="Street, Area, City" style={inputStyle}
                onFocus={e => { e.target.style.borderColor='#0F3D1F'; e.target.style.boxShadow='0 0 0 3px rgba(10,46,30,0.08)'; }}
                onBlur={e => { e.target.style.borderColor='#e0ebe5'; e.target.style.boxShadow='none'; }} />
            </div>
          </div>

          <hr style={{ border: 'none', borderTop: '1.5px solid #f0ebe5', margin: '28px 0' }} />

          {/* ── FOOD DETAILS ── */}
          <div style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '1.5px', color: '#C4963C', marginBottom: 18, textTransform: 'uppercase' }}>Food Details</div>

            {/* Number of food items dropdown */}
            <div style={{ marginBottom: 16 }}>
              <label style={{ display:'block', fontSize:13, fontWeight:600, color:'#0F3D1F', marginBottom:8 }}>
                {t(lang, 'give.foodCount')} *
              </label>
              <select
                value={foodCount}
                onChange={e => handleFoodCountChange(Number(e.target.value))}
                style={{ width:'100%', padding:'12px 16px', border:'1.5px solid #DDE8D8', borderRadius:12, fontSize:15, color:'#0F3D1F', background:'#FDFBF7', fontFamily:'inherit', outline:'none' }}
              >
                {Array.from({length:10},(_,i)=>i+1).map(n=>(
                  <option key={n} value={n}>{n} {n===1?'item':'items'}</option>
                ))}
              </select>
            </div>

            {/* Per-item text inputs */}
            <div style={{ display:'flex', flexDirection:'column', gap:10, marginBottom:16 }}>
              {Array.from({length:foodCount},(_,i)=>(
                <input
                  key={i}
                  type="text"
                  placeholder={`${t(lang,'give.foodItem').replace('Item',`Item ${i+1}`)}`}
                  value={foodItems[i]||''}
                  onChange={e=>{const a=[...foodItems];a[i]=e.target.value;setFoodItems(a);}}
                  style={{ width:'100%', padding:'12px 16px', border:'1.5px solid #DDE8D8', borderRadius:12, fontSize:15, color:'#0F3D1F', background:'#FDFBF7', fontFamily:'inherit', outline:'none', boxSizing:'border-box' }}
                />
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 14, marginBottom: 14 }}>
              <div>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#1B5E38', marginBottom: 6 }}>Serves (no. of people) *</label>
                <input required type="number" min="1" step="1" value={form.approx_kg} onChange={e => set('approx_kg', e.target.value)}
                  placeholder="e.g. 50" style={inputStyle}
                  onFocus={e => { e.target.style.borderColor='#0F3D1F'; e.target.style.boxShadow='0 0 0 3px rgba(10,46,30,0.08)'; }}
                  onBlur={e => { e.target.style.borderColor='#e0ebe5'; e.target.style.boxShadow='none'; }} />
              </div>
            </div>

            {/* ── PICKUP ADDRESS with GPS ── */}
            <div style={{ marginBottom: 14 }}>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#1B5E38', marginBottom: 8 }}>
                Pickup Address *
              </label>

              {/* GPS detect button */}
              <button type="button" onClick={detectLocation} disabled={gpsLoading}
                style={{
                  width: '100%', padding: '12px 16px', marginBottom: 10,
                  borderRadius: 12, border: '1.5px solid #1B5E38',
                  background: gpsLoading ? '#f0fdf4' : 'linear-gradient(135deg,#f0fdf4,#dcfce7)',
                  color: '#1B5E38', fontSize: 14, fontWeight: 700,
                  cursor: gpsLoading ? 'not-allowed' : 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  transition: 'all 0.2s', boxSizing: 'border-box',
                }}>
                {gpsLoading
                  ? <><span style={{ fontSize: 16 }}>⏳</span> Detecting your location…</>
                  : <><span style={{ fontSize: 16 }}>🎯</span> Detect My Location (GPS)</>}
              </button>

              {/* GPS confirmed banner */}
              {gpsConfirmed && pinLat && pinLng && (
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10,
                  padding: '9px 14px', marginBottom: 10, gap: 8, flexWrap: 'wrap',
                }}>
                  <div>
                    <span style={{ color: '#166534', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5 }}>
                      ✅ GPS coordinates saved
                    </span>
                    <div style={{ color: '#6B8A7A', fontSize: 11, marginTop: 2 }}>
                      Address shown is approximate — add floor, building, or landmark below if needed
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <a
                      href={`https://www.google.com/maps?q=${pinLat},${pinLng}`}
                      target="_blank" rel="noopener noreferrer"
                      style={{ color: '#1B5E38', fontSize: 12, fontWeight: 700, textDecoration: 'underline' }}>
                      Verify ↗
                    </a>
                    <button type="button" onClick={() => { setPinLat(null); setPinLng(null); setGpsConfirmed(false); set('pickup_address', ''); }}
                      style={{ color: '#dc2626', fontSize: 12, fontWeight: 600, background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}>
                      Remove
                    </button>
                  </div>
                </div>
              )}

              {/* GPS error */}
              {gpsError && (
                <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 10, padding: '9px 14px', color: '#dc2626', fontSize: 12, fontWeight: 600, marginBottom: 10 }}>
                  ⚠️ {gpsError}
                </div>
              )}

              {/* Address text field */}
              <input required value={form.pickup_address}
                onChange={e => set('pickup_address', e.target.value)}
                placeholder="Or type: Shop No., Floor, Building, Area, City"
                style={inputStyle}
                onFocus={e => { e.target.style.borderColor='#0F3D1F'; e.target.style.boxShadow='0 0 0 3px rgba(10,46,30,0.08)'; }}
                onBlur={e => { e.target.style.borderColor='#e0ebe5'; e.target.style.boxShadow='none'; }} />
              <p style={{ fontSize: 11, color: '#A8B5AD', marginTop: 5 }}>
                GPS pins your exact spot. Add shop no., floor or landmark in the field above — GPS coordinates are kept.
              </p>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#1B5E38', marginBottom: 6 }}>Ready for Pickup By *</label>
              <input required type="datetime-local" value={form.ready_by} onChange={e => set('ready_by', e.target.value)}
                min={minReadyBy}
                style={inputStyle}
                onFocus={e => { e.target.style.borderColor='#0F3D1F'; e.target.style.boxShadow='0 0 0 3px rgba(10,46,30,0.08)'; }}
                onBlur={e => { e.target.style.borderColor='#e0ebe5'; e.target.style.boxShadow='none'; }} />
            </div>
          </div>

          <hr style={{ border: 'none', borderTop: '1.5px solid #f0ebe5', margin: '28px 0' }} />

          {/* ── FOOD PHOTOS ── */}
          <div style={{ marginBottom: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '1.5px', color: '#C4963C', textTransform: 'uppercase' }}>{t(lang, 'give.photos')}</div>
              {photos.length > 0 && photos.length < 3 && (
                <span style={{ fontSize: 12, color: '#1B5E38', fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}
                  onClick={() => { if (fileRef.current) { fileRef.current.value = ''; fileRef.current.click(); } }}>+ Add more</span>
              )}
            </div>
            <input ref={fileRef} type="file" accept="image/*" multiple style={{ display: 'none' }}
              onChange={e => handlePhotos(e.target.files)} />
            {photos.length === 0 ? (
              <div onClick={() => fileRef.current?.click()}
                onDragOver={e => { e.preventDefault(); e.currentTarget.style.borderColor='#0F3D1F'; e.currentTarget.style.background='#f0f7f0'; }}
                onDragLeave={e => { e.currentTarget.style.borderColor='#DDE8D8'; e.currentTarget.style.background='#FDFBF7'; }}
                onDrop={e => { e.preventDefault(); handlePhotos(e.dataTransfer.files); e.currentTarget.style.borderColor='#DDE8D8'; e.currentTarget.style.background='#FDFBF7'; }}
                style={{ border: '2px dashed #DDE8D8', borderRadius: 14, padding: '28px 20px', textAlign: 'center', cursor: 'pointer', background: '#FDFBF7', transition: 'all 0.2s' }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>📸</div>
                <div style={{ fontSize: 14, fontWeight: 600, color: '#0F3D1F', marginBottom: 4 }}>{t(lang, 'give.photosTap')}</div>
                <div style={{ fontSize: 12, color: '#A8B5AD' }}>{t(lang, 'give.photosHint')}</div>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(120px,1fr))', gap: 10 }}>
                {photoPreviews.map((src, i) => src && (
                  <div key={i} style={{ position: 'relative', borderRadius: 10, overflow: 'hidden', border: '1.5px solid #DDE8D8', aspectRatio: '1', background: '#f0ebe5' }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt={`Photo ${i+1}`} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    <button type="button" onClick={() => removePhoto(i)}
                      style={{ position: 'absolute', top: 5, right: 5, width: 24, height: 24, borderRadius: '50%', background: 'rgba(0,0,0,0.6)', border: 'none', color: '#fff', fontSize: 12, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
                  </div>
                ))}
                {photos.length < 3 && (
                  <div onClick={() => { if (fileRef.current) { fileRef.current.value = ''; fileRef.current.click(); } }}
                    style={{ borderRadius: 10, border: '2px dashed #DDE8D8', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', aspectRatio: '1', cursor: 'pointer', background: '#FDFBF7', gap: 4 }}>
                    <span style={{ fontSize: 22, color: '#A8B5AD' }}>+</span>
                    <span style={{ fontSize: 11, color: '#A8B5AD' }}>Add</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 10, padding: '12px 16px', color: '#dc2626', fontSize: 13, fontWeight: 600, marginTop: 16 }}>
              ⚠️ {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-gold"
            style={{ width: '100%', justifyContent: 'center', marginTop: 28, fontSize: 16, padding: '16px', opacity: loading ? 0.7 : 1 }}>
            {loading ? 'Submitting…' : 'Submit Pickup Request →'}
          </button>

          <p style={{ textAlign: 'center', fontSize: 12, color: '#A8B5AD', marginTop: 14 }}>
            No login required · Your data is kept private
          </p>
        </form>
      </div>
    </div>
  );
}
