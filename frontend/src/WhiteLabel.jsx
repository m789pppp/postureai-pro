/**
 * WhiteLabel.jsx — Posmoz Phase 12
 * Complete white-label configuration: branding, domain, colors, emails, login page
 */
import { SUPPORT_EMAIL } from "./config/contact.js";
import { useState, useEffect } from "react";

/**
 * Honest notice about what this panel currently changes.
 *
 * The config saves 21 fields and persists them, but only two have any visible
 * effect today — the favicon and the browser-tab title. The three CSS custom
 * properties it sets (--brand-primary, --brand-bg, --brand-font) are read by no
 * stylesheet in the codebase, so colours, logo, tagline, footer, login copy and
 * the rest are stored and never applied. An admin configuring all of it and
 * seeing nothing change has no way to tell whether they did it wrong.
 */
function NotAppliedNotice({ children }) {
  return (
    <div style={{ display:"flex", gap:8, alignItems:"flex-start", margin:"0 0 14px",
      padding:"10px 12px", borderRadius:9,
      background:"rgba(214,162,76,.08)", border:"1px solid rgba(214,162,76,.26)" }}>
      <span style={{ fontSize:13, lineHeight:1.3 }}>⚠️</span>
      <span style={{ fontSize:11.5, color:"#D6A24C", lineHeight:1.55 }}>{children}</span>
    </div>
  );
}
import { BrandingAPI } from "./services/api.js";
import { useBodyScrollLock } from "./lib/useBodyScrollLock.js";

const DEFAULT_CONFIG = {
  companyName: "Posmoz",
  tagline: "Smart Posture Intelligence",
  primaryColor: "#6366f1",
  accentColor: "#0ea5e9",
  bgColor: "#0f172a",
  logoUrl: "",
  faviconUrl: "",
  customDomain: "",
  supportEmail: SUPPORT_EMAIL,
  privacyUrl: "",
  termsUrl: "",
  hidePosmozBranding: false,
  customLoginBg: "",
  emailFromName: "Posmoz",
  emailFromAddress: "noreply@posmoz.com",
  footerText: "© 2026 Posmoz. All rights reserved.",
  welcomeMessage: "Welcome to your posture dashboard",
  loginBtnText: "Sign in with Google",
  fontFamily: "Inter",
  borderRadius: "12",
  showPoweredBy: true,
};

const FONT_OPTIONS = ["Inter","Poppins","Roboto","Nunito","DM Sans","Plus Jakarta Sans"];
const PRESET_THEMES = [
  { name:"Ocean",    primary:"#0ea5e9", accent:"#6366f1", bg:"#0a1628" },
  { name:"Forest",   primary:"#10b981", accent:"#f59e0b", bg:"#071a13" },
  { name:"Sunset",   primary:"#f59e0b", accent:"#ef4444", bg:"#1a0e07" },
  { name:"Lavender", primary:"#8b5cf6", accent:"#ec4899", bg:"#120a1a" },
  { name:"Midnight", primary:"#64748b", accent:"#94a3b8", bg:"#0a0a0f" },
  { name:"Rose",     primary:"#f43f5e", accent:"#fb923c", bg:"#1a070e" },
];

export function WhiteLabel({ profile, cs, lang, onClose }) {
  useBodyScrollLock();
  const [config, setConfig] = useState({ ...DEFAULT_CONFIG, companyName: profile?.company || "Posmoz" });
  const [tab, setTab] = useState("branding");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [, setLoading] = useState(true);
  const [previewMode, setPreviewMode] = useState(false);

  useEffect(() => {
    let cancelled = false;
    BrandingAPI.get()
      .then(d => {
        if (cancelled) return;
        const saved = d?.branding || {};
        if (Object.keys(saved).length) {
          setConfig(prev => ({ ...prev, ...saved }));
        }
      })
      .catch(() => {}) // no saved config yet, or not authorized — keep defaults
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const set = (k, v) => setConfig(p => ({ ...p, [k]: v }));

  const save = async () => {
    setSaving(true); setSaveError("");
    try {
      await BrandingAPI.save(config);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setSaveError(e?.message || "Couldn't save — try again");
    } finally {
      setSaving(false);
    }
  };

  const applyPreset = (t) => {
    setConfig(p => ({ ...p, primaryColor: t.primary, accentColor: t.accent, bgColor: t.bg }));
  };

  const tabs = [
    { id: "branding", label: "Branding", icon: "🎨" },
    { id: "domain",   label: "Domain",   icon: "🌐" },
    { id: "login",    label: "Login Page",icon: "🔐" },
    { id: "emails",   label: "Emails",   icon: "📧" },
    { id: "advanced", label: "Advanced", icon: "⚙️" },
  ];

  const InputRow = ({ label, value, onChange, placeholder, type="text", hint }) => (
    <div style={{ marginBottom: 16 }}>
      <label style={{ fontSize: 12, fontWeight: 600, color: cs.muted, display: "block", marginBottom: 5 }}>{label}</label>
      <input
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ width: "100%", background: "rgba(255,255,255,0.05)", border: `1px solid ${cs.border}`, color: cs.text, borderRadius: 9, padding: "9px 13px", fontSize: 13, outline: "none", boxSizing: "border-box" }}
      />
      {hint && <div style={{ fontSize: 11, color: cs.muted, marginTop: 4 }}>{hint}</div>}
    </div>
  );

  const Toggle = ({ label, value, onChange, hint }) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0", borderBottom: `1px solid ${cs.border}` }}>
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: cs.text }}>{label}</div>
        {hint && <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>{hint}</div>}
      </div>
      <div onClick={() => onChange(!value)} style={{ width: 44, height: 24, borderRadius: 12, background: value ? config.primaryColor : "rgba(255,255,255,0.1)", cursor: "pointer", position: "relative", transition: "background .2s", flexShrink: 0 }}>
        <div style={{ position: "absolute", top: 3, left: value ? 22 : 3, width: 18, height: 18, borderRadius: "50%", background: "#fff", transition: "left .2s" }} />
      </div>
    </div>
  );

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div style={{ background: cs.card, borderRadius: 20, width: "100%", maxWidth: 1060, height: "88dvh", display: "flex", flexDirection: "column", overflow: "hidden", border: `1px solid ${cs.border}`, boxShadow: "0 32px 80px rgba(0,0,0,0.5)" }}>

        {/* Header */}
        <div style={{ padding: "20px 28px 0", borderBottom: `1px solid ${cs.border}`, background: `linear-gradient(135deg, rgba(139,92,246,0.08), rgba(236,72,153,0.05))` }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div style={{ width: 44, height: 44, borderRadius: 12, background: "linear-gradient(135deg,#8b5cf6,#ec4899)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>🏷️</div>
              <div>
                <div style={{ fontWeight: 800, fontSize: 20, color: cs.text }}>White-Label Configuration</div>
                <div style={{ fontSize: 12, color: cs.muted }}>Fully rebrand Posmoz for your clients</div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button onClick={() => setPreviewMode(p => !p)} style={{ background: previewMode ? "rgba(139,92,246,0.15)" : "transparent", border: `1px solid ${previewMode ? "#8b5cf6" : cs.border}`, color: previewMode ? "#8b5cf6" : cs.text, borderRadius: 10, padding: "8px 16px", cursor: "pointer", fontSize: 13, fontWeight: 600 }}>
                {previewMode ? "✓ Preview On" : "👁 Preview"}
              </button>
              <button onClick={save} disabled={saving} style={{ background: saved ? "#10b981" : "linear-gradient(135deg,#8b5cf6,#ec4899)", border: "none", color: "#fff", borderRadius: 10, padding: "8px 20px", cursor: saving?"default":"pointer", fontWeight: 700, fontSize: 13, transition: "background .3s", opacity: saving?0.7:1 }}>
                {saving ? "Saving..." : saved ? "✓ Saved!" : "Save Changes"}
              </button>
              {saveError && <div style={{ color:"#ef4444", fontSize:12, alignSelf:"center" }}>{saveError}</div>}
              <button onClick={onClose} style={{ background: "rgba(255,255,255,0.07)", border: `1px solid ${cs.border}`, color: cs.text, borderRadius: 10, padding: "8px 14px", cursor: "pointer", fontSize: 13 }} aria-label="Close">✕</button>
            </div>
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            {tabs.map(t => (
              <button key={t.id} onClick={() => setTab(t.id)} style={{ background: tab === t.id ? "rgba(139,92,246,0.15)" : "transparent", border: "none", color: tab === t.id ? "#8b5cf6" : cs.muted, padding: "8px 14px", cursor: "pointer", borderRadius: "8px 8px 0 0", fontWeight: tab === t.id ? 700 : 500, fontSize: 13, borderBottom: tab === t.id ? "2px solid #8b5cf6" : "2px solid transparent" }}>
                {t.icon} {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body — split: form + live preview */}
        <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>

          {/* Form side */}
          <div style={{ flex: 1, overflowY: "auto", padding: 24 }}>

            {/* ── BRANDING ── */}
            {/* What this panel actually changes today.
                Placed once, above every tab, because the gap between "saved"
                and "applied" is invisible from the UI: an admin can configure
                all 21 fields, press Save, get a success state, and see nothing
                change anywhere — with no way to tell whether they did it wrong
                or the product did. */}
            <NotAppliedNotice>
              Saved settings are stored, but only the <b>favicon</b> and the <b>browser-tab
              title</b> are applied to the app today. Colours, logo, tagline, footer and
              login copy are kept for a future release and won't change what your team
              sees yet — talk to us if you need full branding for a rollout.
            </NotAppliedNotice>

            {tab === "branding" && (
              <div>
                <InputRow label="Company / Brand Name" value={config.companyName} onChange={v => set("companyName", v)} placeholder="Acme Corp" />
                <InputRow label="Tagline" value={config.tagline} onChange={v => set("tagline", v)} placeholder="Your brand tagline" />

                {/* Logo upload */}
                <div style={{ marginBottom: 16 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: cs.muted, display: "block", marginBottom: 5 }}>Logo</label>
                  <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <div style={{ width: 56, height: 56, borderRadius: 12, background: "rgba(255,255,255,0.07)", border: `1px dashed ${cs.border}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: config.logoUrl ? 28 : 22, overflow: "hidden" }}>
                      {config.logoUrl ? <img src={config.logoUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "contain" }} /> : "🖼"}
                    </div>
                    <div>
                      {/* "Upload Logo" called logoRef.current?.click() and
                          there is no <input type="file"> anywhere in this file,
                          so it was a silent no-op. Removed rather than faked;
                          the URL field beside it always worked and is now the
                          labelled path. */}
                      <InputRow label="Logo URL" value={config.logoUrl} onChange={v => set("logoUrl", v)} placeholder="https://…/logo.svg" />
                    </div>
                  </div>
                </div>

                {/* Color pickers */}
                <div style={{ marginBottom: 16 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: cs.muted, display: "block", marginBottom: 8 }}>Brand Colors</label>
                  <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                    {[["Primary", "primaryColor"], ["Accent", "accentColor"], ["Background", "bgColor"]].map(([lbl, k]) => (
                      <div key={k} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <input type="color" value={config[k]} onChange={e => set(k, e.target.value)} style={{ width: 36, height: 36, borderRadius: 8, border: "none", cursor: "pointer", background: "none" }} />
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 600, color: cs.text }}>{lbl}</div>
                          <div style={{ fontSize: 11, color: cs.muted, fontFamily: "monospace" }}>{config[k]}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Preset themes */}
                <div style={{ marginBottom: 20 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: cs.muted, display: "block", marginBottom: 8 }}>Quick Theme Presets</label>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {PRESET_THEMES.map(t => (
                      <button key={t.name} onClick={() => applyPreset(t)} style={{ display: "flex", alignItems: "center", gap: 6, background: "rgba(255,255,255,0.05)", border: `1px solid ${cs.border}`, color: cs.text, borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontSize: 12 }}>
                        <div style={{ width: 14, height: 14, borderRadius: "50%", background: t.primary }} />
                        {t.name}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Font */}
                <div style={{ marginBottom: 16 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: cs.muted, display: "block", marginBottom: 5 }}>Font Family</label>
                  <select value={config.fontFamily} onChange={e => set("fontFamily", e.target.value)} style={{ width: "100%", background: "rgba(255,255,255,0.05)", border: `1px solid ${cs.border}`, color: cs.text, borderRadius: 9, padding: "9px 13px", fontSize: 13, outline: "none" }}>
                    {FONT_OPTIONS.map(f => <option key={f} value={f} style={{ background: "#1e293b" }}>{f}</option>)}
                  </select>
                </div>

                {/* Border radius */}
                <div style={{ marginBottom: 16 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: cs.muted, display: "block", marginBottom: 5 }}>Border Radius — {config.borderRadius}px</label>
                  <input type="range" min={0} max={24} value={config.borderRadius} onChange={e => set("borderRadius", e.target.value)} style={{ width: "100%" }} />
                </div>

                <Toggle label="Hide 'Powered by Posmoz'" hint="Remove all Posmoz branding from the UI" value={config.hidePosmozBranding} onChange={v => set("hidePosmozBranding", v)} />
                <Toggle label="Show 'Powered by' footer link" hint="Show a small link in the footer" value={config.showPoweredBy} onChange={v => set("showPoweredBy", v)} />

                <InputRow label="Footer Text" value={config.footerText} onChange={v => set("footerText", v)} placeholder="© 2026 Your Company" />
              </div>
            )}

            {/* ── DOMAIN ── */}
            {tab === "domain" && (
              <div>
                <div style={{ background: "rgba(99,102,241,0.08)", border: "1px solid rgba(99,102,241,0.2)", borderRadius: 12, padding: 14, marginBottom: 20, fontSize: 13, color: cs.muted, lineHeight: 1.6 }}>
                  ℹ️ To use a custom domain, add a <b style={{ color: cs.text }}>CNAME record</b> pointing to <code style={{ color: "#a5f3fc" }}>whitelabel.posmoz.com</code> from your DNS provider. SSL is provisioned automatically.
                </div>
                <InputRow label="Custom Domain" value={config.customDomain} onChange={v => set("customDomain", v)} placeholder="app.yourcompany.com" hint="e.g. app.acme.com — must have CNAME to whitelabel.posmoz.com" />
                <InputRow label="Support Email" value={config.supportEmail} onChange={v => set("supportEmail", v)} placeholder="support@yourcompany.com" />
                <InputRow label="Privacy Policy URL" value={config.privacyUrl} onChange={v => set("privacyUrl", v)} placeholder="https://yourcompany.com/privacy" />
                <InputRow label="Terms of Service URL" value={config.termsUrl} onChange={v => set("termsUrl", v)} placeholder="https://yourcompany.com/terms" />

                {/* DNS status checker */}
                <div style={{ background: cs.bg, borderRadius: 12, padding: 16, border: `1px solid ${cs.border}`, marginTop: 8 }}>
                  <div style={{ fontWeight: 700, color: cs.text, marginBottom: 12, fontSize: 13 }}>DNS Status</div>
                  {[
                    { record: "CNAME", host: config.customDomain || "app.yourcompany.com", value: "whitelabel.posmoz.com", status: config.customDomain ? "pending" : "not_set" },
                    { record: "SSL",   host: config.customDomain || "—", value: "Auto-provisioned", status: config.customDomain ? "provisioning" : "not_set" },
                  ].map(r => (
                    <div key={r.record} style={{ display: "flex", gap: 10, alignItems: "center", padding: "8px 0", borderBottom: `1px solid ${cs.border}` }}>
                      <span style={{ fontSize: 11, fontWeight: 700, fontFamily: "monospace", color: "#a5f3fc", width: 48 }}>{r.record}</span>
                      <span style={{ flex: 1, fontSize: 12, color: cs.muted, fontFamily: "monospace" }}>{r.host}</span>
                      <span style={{ fontSize: 11, padding: "2px 10px", borderRadius: 20, background: r.status === "active" ? "rgba(16,185,129,0.1)" : "rgba(245,158,11,0.1)", color: r.status === "active" ? "#10b981" : "#f59e0b", fontWeight: 600 }}>
                        {r.status === "active" ? "✓ Active" : r.status === "pending" ? "⏳ Pending" : r.status === "provisioning" ? "⏳ Provisioning" : "— Not set"}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* ── LOGIN PAGE ── */}
            {tab === "login" && (
              <div>
                <InputRow label="Welcome Message" value={config.welcomeMessage} onChange={v => set("welcomeMessage", v)} placeholder="Welcome to your posture dashboard" />
                <InputRow label="Login Button Text" value={config.loginBtnText} onChange={v => set("loginBtnText", v)} placeholder="Sign in with Google" />
                <div style={{ marginBottom: 16 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: cs.muted, display: "block", marginBottom: 5 }}>Login Page Background</label>
                  <div style={{ display: "flex", gap: 10 }}>
                    <input type="color" value={config.bgColor} onChange={e => set("bgColor", e.target.value)} style={{ width: 42, height: 42, borderRadius: 8, border: "none", cursor: "pointer" }} />
                    <input value={config.customLoginBg} onChange={e => set("customLoginBg", e.target.value)} placeholder="Or background image URL" style={{ flex: 1, background: "rgba(255,255,255,0.05)", border: `1px solid ${cs.border}`, color: cs.text, borderRadius: 9, padding: "9px 13px", fontSize: 13, outline: "none" }} />
                  </div>
                </div>

                {/* SSO options */}
                <div style={{ background: cs.bg, borderRadius: 12, padding: 16, border: `1px solid ${cs.border}`, marginTop: 8 }}>
                  <div style={{ fontWeight: 700, color: cs.text, marginBottom: 12, fontSize: 13 }}>Login Methods</div>
                  {["Google SSO", "Microsoft SSO", "SAML 2.0", "Email / Password", "Magic Link"].map(m => (
                    <Toggle key={m} label={m} value={["Google SSO", "Email / Password"].includes(m)} onChange={() => {}} disabled />
                  ))}
                </div>
              </div>
            )}

            {/* ── EMAILS ── */}
            {tab === "emails" && (
              <div>
                <InputRow label="From Name" value={config.emailFromName} onChange={v => set("emailFromName", v)} placeholder="Posmoz" />
                <InputRow label="From Address" value={config.emailFromAddress} onChange={v => set("emailFromAddress", v)} placeholder="noreply@yourcompany.com" hint="Must be verified in your SMTP settings" type="email" />

                <div style={{ background: cs.bg, borderRadius: 12, padding: 16, border: `1px solid ${cs.border}`, marginTop: 8 }}>
                  <div style={{ fontWeight: 700, color: cs.text, marginBottom: 12, fontSize: 13 }}>Email Templates</div>
                  {["Welcome Email", "Weekly Report", "Alert Notification", "Invoice", "Password Reset", "Invite Team Member"].map(t => (
                    <div key={t} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: `1px solid ${cs.border}` }}>
                      <span style={{ fontSize: 13, color: cs.text }}>📧 {t}</span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button disabled title="Email template editing isn't available yet" style={{ background: "transparent", border: `1px solid ${cs.border}`, color: cs.muted, borderRadius: 7, padding: "4px 11px", cursor: "not-allowed", fontSize: 11, opacity: .5 }}>Preview</button>
                        <button disabled title="Email template editing isn't available yet" style={{ background: "transparent", border: `1px solid ${cs.border}`, color: "#8b5cf6", borderRadius: 7, padding: "4px 11px", cursor: "not-allowed", fontSize: 11, opacity: .5 }}>Edit</button>
                      </div>
                    </div>
                  ))}
                </div>

                <div style={{ marginTop: 16, background: cs.bg, borderRadius: 12, padding: 16, border: `1px solid ${cs.border}` }}>
                  <div style={{ fontWeight: 700, color: cs.text, marginBottom: 10, fontSize: 13 }}>SMTP Configuration</div>
                  <NotAppliedNotice>
                    Custom SMTP isn't available yet — these fields don't save and outgoing
                    mail still uses the Posmoz sender. Contact us if you need your own domain.
                  </NotAppliedNotice>
                  <InputRow label="SMTP Host" value="" onChange={() => {}} placeholder="smtp.yourcompany.com" disabled />
                  <InputRow label="SMTP Port" value="" onChange={() => {}} placeholder="587" disabled />
                  <InputRow label="SMTP Username" value="" onChange={() => {}} placeholder="apikey" disabled />
                  <InputRow label="SMTP Password" value="" onChange={() => {}} placeholder="••••••••••" type="password" disabled />
                  <button disabled title="Custom SMTP isn't available yet" style={{ background: "linear-gradient(135deg,#8b5cf6,#ec4899)", border: "none", color: "#fff", borderRadius: 9, padding: "9px 20px", cursor: "not-allowed", fontWeight: 700, fontSize: 13, opacity: .45 }}>Test Connection</button>
                </div>
              </div>
            )}

            {/* ── ADVANCED ── */}
            {tab === "advanced" && (
              <div>
                <div style={{ background: cs.bg, borderRadius: 12, padding: 16, border: `1px solid ${cs.border}`, marginBottom: 16 }}>
                  <div style={{ fontWeight: 700, color: cs.text, marginBottom: 12, fontSize: 13 }}>Feature Visibility</div>
                  {[
                    ["AI Coaching panel", true],
                    ["Gamification & Leaderboard", true],
                    ["Billing Dashboard", true],
                    ["Team Invites", true],
                    ["Export CSV/PDF", true],
                    ["API Marketplace", false],
                  ].map(([label, on]) => (
                    <Toggle key={label} label={label} value={on} onChange={() => {}} disabled />
                  ))}
                </div>

                <div style={{ background: cs.bg, borderRadius: 12, padding: 16, border: `1px solid ${cs.border}`, marginBottom: 16 }}>
                  <div style={{ fontWeight: 700, color: cs.text, marginBottom: 12, fontSize: 13 }}>Custom CSS / JS</div>
                  <label style={{ fontSize: 12, color: cs.muted, display: "block", marginBottom: 5 }}>Custom CSS injection</label>
                  <textarea rows={5} placeholder=":root { --brand: #ff0066; } .sidebar { display: none; }" style={{ width: "100%", background: "rgba(0,0,0,0.2)", border: `1px solid ${cs.border}`, color: "#a5f3fc", borderRadius: 9, padding: "10px 13px", fontSize: 12, fontFamily: "monospace", outline: "none", resize: "vertical", boxSizing: "border-box" }} />
                  <label style={{ fontSize: 12, color: cs.muted, display: "block", margin: "10px 0 5px" }}>Custom JS (head)</label>
                  <textarea rows={3} placeholder="window.analytics.init('UA-XXXXX')" style={{ width: "100%", background: "rgba(0,0,0,0.2)", border: `1px solid ${cs.border}`, color: "#fde68a", borderRadius: 9, padding: "10px 13px", fontSize: 12, fontFamily: "monospace", outline: "none", resize: "vertical", boxSizing: "border-box" }} />
                </div>

                <div style={{ background: "rgba(239,68,68,0.06)", border: "1px solid rgba(239,68,68,0.2)", borderRadius: 12, padding: 16 }}>
                  <div style={{ fontWeight: 700, color: "#ef4444", marginBottom: 10, fontSize: 13 }}>⚠️ Danger Zone</div>
                  {/* Had no onClick. This one needed no backend — it just restores the
                      local form to DEFAULT_CONFIG for the admin to save. */}
                  <button onClick={() => { if (window.confirm("Reset all branding fields to their defaults? You'll still need to press Save.")) setConfig({ ...DEFAULT_CONFIG }); }}
                    style={{ background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.3)", color: "#ef4444", borderRadius: 9, padding: "9px 18px", cursor: "pointer", fontWeight: 600, fontSize: 13 }}>Reset to Default Branding</button>
                </div>
              </div>
            )}
          </div>

          {/* ── LIVE PREVIEW ── */}
          <div style={{ width: 340, borderLeft: `1px solid ${cs.border}`, padding: 20, overflowY: "auto", background: "rgba(0,0,0,0.2)" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: cs.muted, marginBottom: 12, textTransform: "uppercase", letterSpacing: 1 }}>Live Preview</div>

            {/* Mini login preview */}
            <div style={{ borderRadius: 14, overflow: "hidden", border: `1px solid ${cs.border}`, marginBottom: 14 }}>
              <div style={{ background: config.bgColor, padding: 24, display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
                <div style={{ width: 48, height: 48, borderRadius: 12, background: config.primaryColor, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>
                  {config.logoUrl ? <img src={config.logoUrl} alt="" style={{ width: 40, height: 40, objectFit: "contain" }} /> : "💡"}
                </div>
                <div style={{ fontFamily: config.fontFamily, fontWeight: 800, fontSize: 16, color: "#fff", textAlign: "center" }}>{config.companyName}</div>
                <div style={{ fontFamily: config.fontFamily, fontSize: 11, color: "rgba(255,255,255,0.5)", textAlign: "center" }}>{config.tagline}</div>
                <div style={{ fontFamily: config.fontFamily, fontSize: 12, color: "rgba(255,255,255,0.6)", textAlign: "center" }}>{config.welcomeMessage}</div>
                <button style={{ fontFamily: config.fontFamily, background: config.primaryColor, border: "none", color: "#fff", borderRadius: parseInt(config.borderRadius), padding: "10px 20px", cursor: "pointer", fontWeight: 700, fontSize: 13, width: "100%" }}>{config.loginBtnText}</button>
                {config.showPoweredBy && !config.hidePosmozBranding && (
                  <div style={{ fontSize: 10, color: "rgba(255,255,255,0.3)", fontFamily: config.fontFamily }}>Powered by Posmoz</div>
                )}
              </div>
            </div>

            {/* Mini dashboard preview */}
            <div style={{ borderRadius: 14, overflow: "hidden", border: `1px solid ${cs.border}` }}>
              <div style={{ background: config.bgColor, padding: 14 }}>
                <div style={{ display: "flex", gap: 6, marginBottom: 10, alignItems: "center" }}>
                  <div style={{ width: 20, height: 20, borderRadius: 5, background: config.primaryColor, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10 }}>💡</div>
                  <div style={{ fontFamily: config.fontFamily, fontSize: 11, fontWeight: 700, color: "#fff" }}>{config.companyName}</div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  {["Score", "Sessions", "Streak", "Rank"].map((m, i) => (
                    <div key={m} style={{ background: "rgba(255,255,255,0.05)", borderRadius: parseInt(config.borderRadius) * 0.6, padding: 8 }}>
                      <div style={{ fontSize: 14, fontWeight: 800, color: i === 0 ? config.primaryColor : i === 1 ? config.accentColor : "#fff", fontFamily: config.fontFamily }}>{["84", "12", "7d", "#3"][i]}</div>
                      <div style={{ fontSize: 11, color: "rgba(255,255,255,0.4)", fontFamily: config.fontFamily }}>{m}</div>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 8, fontSize: 11, color: "rgba(255,255,255,0.25)", fontFamily: config.fontFamily, textAlign: "center" }}>
                  {!config.hidePosmozBranding && config.showPoweredBy ? "Powered by Posmoz" : config.footerText}
                </div>
              </div>
            </div>

            {/* Color swatch */}
            <div style={{ marginTop: 14, display: "flex", gap: 8 }}>
              {[config.primaryColor, config.accentColor, config.bgColor].map((c, i) => (
                <div key={i} style={{ flex: 1, height: 32, borderRadius: 8, background: c, border: `1px solid ${cs.border}`, display: "flex", alignItems: "flex-end", justifyContent: "center", paddingBottom: 4 }}>
                  <span style={{ fontSize: 10.5, color: "rgba(255,255,255,0.7)", fontFamily: "monospace" }}>{c}</span>
                </div>
              ))}
            </div>

            <div style={{ marginTop: 14, fontSize: 11, color: cs.muted, lineHeight: 1.6 }}>
              Font: <b style={{ color: cs.text }}>{config.fontFamily}</b><br />
              Radius: <b style={{ color: cs.text }}>{config.borderRadius}px</b><br />
              Domain: <b style={{ color: config.customDomain ? "#10b981" : cs.muted }}>{config.customDomain || "Not configured"}</b>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
