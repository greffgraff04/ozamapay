"use client";
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import {
  Home, Send, PlusCircle, Banknote, CreditCard, History, User, Landmark, ChevronLeft,
  Smartphone, Bitcoin, Gamepad2, CheckCircle2, Upload, Info, ChevronRight,
  ArrowDown, ArrowUp, ArrowDownCircle, ArrowUpCircle, Bell, Wallet2, Settings,
  ShieldCheck, Zap, Clock, Copy, QrCode, ArrowLeftRight, ShieldEllipsis, Activity, FileText, Camera, X,
  Shield, BadgeCheck, Briefcase, TrendingUp, Star, Pencil, Download, Share2,
  HelpCircle, CreditCard as CardIcon, Eye, EyeOff, Lock, Unlock, ShoppingCart, Phone,
  ChevronDown, RefreshCw, AlertTriangle, PlayCircle,
  MessageCircle, Wrench, XCircle
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useTheme } from '../../contexts/ThemeContext';
import { isBusinessHours, BUSINESS_HOURS_SCHEDULE, AFTER_HOURS_NOTE } from '../lib/businessHours';
import { parseMerchant } from '../../lib/merchant';
import { MerchantAvatar } from '@/components/MerchantAvatar';
import { CardCreationConfirmSheet } from '@/components/CardCreationConfirmSheet';
 
// StroWallet klarifye (15 out 2026): "Billing Address" AFICHAJ la se adrès
// StroWallet la (vini ak kat la), PA adrès KYC kliyan an. Payload API a
// (create-nfc-card, strowallet.service.ts) kontinye voye VRÈ adrès kliyan
// an — sa a se AFICHAJ sèlman.
const CARD_BILLING = {
  street: '1007 N Orange St. 4th Floor',
  city: 'Wilmington',
  state: 'Delaware',
  zip: '19801',
  country: 'United States',
};

const CARD_PROVIDER_OPTIONS: { key: 'STROWALLET_NFC' | 'BSICARDS_MASTERCARD_EUR'; label: string; sublabel: string }[] = [
  { key: 'STROWALLET_NFC', label: 'Visa', sublabel: 'USD · depo minim $3' },
  // 30/11/2026 — Option Mastercard EUR masquée temporairement : le fournisseur
  // de cartes EUR est en panne (chaque création renvoie une page d'erreur HTML).
  // On garde l'entrée en commentaire pour la rétablir dès que le fournisseur
  // refonctionne. Les cartes EUR déjà actives continuent de s'afficher et de
  // fonctionner : le rendu se base sur card.provider/currency lus en base, pas
  // sur cette liste. Le garde serveur correspondant est dans cards.service.ts.
  // { key: 'BSICARDS_MASTERCARD_EUR', label: 'Mastercard', sublabel: 'EUR · kreye vid, rechaje apre' },
];

const PAYMENT_INFO = {
  bank_usd: { acc: "1920222", name: "Ralph Olivier Greffin", bank: "Capital Bank (USD)" },
  bank_htg: { acc: "000-000-000", name: "Ralph Olivier Greffin", bank: "Capital Bank (Gourdes)" },
  meru: { acc: "oliou04@gmail.com", name: "Ralph Olivier Greffin" },
  zelle: { acc: "786 868 6782", name: "Ralph Olivier Greffin" },
  cashapp: { acc: "$Pascoue93", name: "Ralph Olivier Greffin" },
  usdt: { acc: "TBVM2M4UgjF4aWfseHVDuW1ZTKc7dTTWbi", name: "TRC20 Network" },
  natcash: { label: 'MonCash / NatCash', value: 'À konfigire - Kontakte sipò nou', note: 'HTG Transfer' }
};

const FINANCE_ACCOUNTS: Record<string, { label: string; info: string; warning?: string }> = {
  meru:    { label: 'Email Meru',     info: 'oliou04@gmail.com' },
  zelle:   { label: 'Nimewo Zelle',   info: '786 868 6782' },
  cashapp: { label: 'CashApp Tag',    info: '$Pascoue93' },
  usdt:    { label: 'Adrès TRC20',    info: 'TBVM2M4UgjF4aWfseHVDuW1ZTKc7dTTWbi', warning: '⚠️ Sèlman rezo TRC20!' },
  natcash: { label: 'Nimewo NatCash', info: '1920222' },
};

const promos = [
  { src: '/promo-1.jpg', alt: 'Yon pwodwi nasyonal' },
  { src: '/promo-2.jpg', alt: 'Yon kat pou tout tranzaksyon' },
  { src: '/promo-3.jpg', alt: 'Verifye jodi a, sekirize pou toujou' },
];
const loopedPromos = [...promos, ...promos]; // doublike pou boukle san koupi
 
const formatTimeAgo = (dateString: string) => {
  if (!dateString) return "Kounye a";
  const date = new Date(dateString);
  const now = new Date();
  const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (diffInSeconds < 60) return "Kounye a";
  const diffInMinutes = Math.floor(diffInSeconds / 60);
  if (diffInMinutes < 60) return `${diffInMinutes}m`;
  const diffInHours = Math.floor(diffInMinutes / 60);
  if (diffInHours < 24) return `${diffInHours}h`;
  const diffInDays = Math.floor(diffInHours / 24);
  if (diffInDays === 1) return "Yè";
  if (diffInDays < 30) return `${diffInDays}j`;
  const diffInMonths = Math.floor(diffInDays / 30);
  if (diffInMonths < 12) return `${diffInMonths}mwa`;
  return `${Math.floor(diffInMonths / 12)}an`;
};
 
const formatTxDate = (iso: string) => {
  const d = new Date(iso);
  const day = d.getDate();
  const month = d.toLocaleString('en-US', { month: 'short' });
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${day} ${month}, ${hh}:${mm}`;
};

const signOut = async () => {
  localStorage.clear();
  document.cookie = "token=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
  window.location.replace("/login");
};

const getCardBrandLabel = (brand?: string | null) => {
  if ((brand || '').toLowerCase().includes('mastercard')) return 'MASTERCARD';
  return 'VISA';
};

const getCurrencySymbol = (currency?: string | null) => {
  if (currency === 'EUR') return '€';
  return '$';
};

function VideoGuideBadge({ phrase }: { phrase: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full active:opacity-70"
        style={{ background: 'rgba(255,122,0,0.15)', border: '1px solid rgba(255,122,0,0.35)', color: '#FF7A00', fontSize: 11, fontWeight: 700 }}
      >
        <PlayCircle size={14} />
        Wè Guide
      </button>
      {open && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center p-6"
          style={{ background: 'rgba(0,0,0,0.78)' }}
          onClick={() => setOpen(false)}
        >
          <div
            className="relative w-full max-w-[340px] rounded-3xl p-6 border shadow-2xl flex flex-col items-center text-center"
            style={{ background: '#0F121E', borderColor: 'rgba(255,122,0,0.25)' }}
            onClick={e => e.stopPropagation()}
          >
            <PlayCircle size={40} style={{ color: '#FF7A00' }} className="mb-3" />
            <p className="font-black italic uppercase text-[15px] tracking-[0.5px] text-white mb-2">{phrase}</p>
            <p className="text-[12px] uppercase tracking-[1px] font-bold mb-1" style={{ color: '#FF7A00' }}>Video tutoryèl</p>
            <p className="text-[13px] text-white/60 mb-5">Guide video ap disponib byento!</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="w-full py-3 rounded-xl font-bold text-[13px] uppercase"
              style={{ background: '#FF7A00', color: '#0F121E' }}
            >
              Fèmen
            </button>
          </div>
        </div>
      )}
    </>
  );
}

// Pil kat vityèl — peek-stack: kat aktif la devan, lòt(y) kat yo parèt an pati
// dèyè li. Tap/swipe kat devan an pou avanse; tap yon kat dèyè pou mennen l
// devan. Kat dèyè yo montre MWENS pase kat devan an (jis OZAMAPAY + estati) —
// pa gen nimewo/CVV/non pou okenn kat, kèlkeswa pozisyon li nan pil la.
function CardStackView({
  cards, activeIndex, onSelectIndex, peek, radius, showCardDetails,
}: {
  cards: any[];
  activeIndex: number;
  onSelectIndex: (i: number) => void;
  peek: number;
  radius: number;
  showCardDetails: boolean;
}) {
  const n = cards.length;
  const pointerStart = useRef<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [cardHeight, setCardHeight] = useState(0);

  // Mezire lajè reyèl la an px epi kalkile wotè kat la ($lajè / 1.586) — pi
  // fyab pase CSS aspectRatio sou yon eleman absolute-positioned ki gen
  // transform:scale() sou li (ka mal rezoud nan sèten navigatè, kite yon
  // vid ki montre fon BLAN tèm klè a dèyè li — wè ThemeContext glass.headerBg).
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setCardHeight(el.clientWidth / 1.586);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (n === 0) return null;
  const active = ((activeIndex % n) + n) % n;

  const advance = (dir: number) => onSelectIndex(((active + dir) % n + n) % n);

  const handlePointerDown = (e: React.PointerEvent) => {
    pointerStart.current = { x: e.clientX, y: e.clientY };
  };
  const handlePointerUp = (e: React.PointerEvent) => {
    if (!pointerStart.current) return;
    const dx = e.clientX - pointerStart.current.x;
    const dy = e.clientY - pointerStart.current.y;
    pointerStart.current = null;
    if (Math.abs(dx) > 44 || Math.abs(dy) > 34) advance(dy < 0 || dx < 0 ? 1 : -1);
  };

  return (
    <>
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        style={{
          position: 'relative', width: '100%',
          height: cardHeight ? cardHeight + peek * (n - 1) : 0,
          background: 'transparent', borderRadius: radius,
          touchAction: 'none', userSelect: 'none',
        }}
      >
        {cardHeight > 0 && cards.map((c, i) => {
          const depth = (i - active + n) % n;
          const front = depth === 0;
          const frozen = c?.status === 'FROZEN';
          return (
            <div
              key={c.cardId ?? i}
              onClick={() => (front ? advance(1) : onSelectIndex(i))}
              style={{
                position: 'absolute', left: 0, right: 0, top: peek * (n - 1), height: cardHeight,
                background: '#0A0A0C', borderRadius: radius, overflow: 'hidden', cursor: 'pointer',
                transformOrigin: 'top center',
                transform: `translateY(${-peek * depth}px) scale(${1 - depth * 0.048})`,
                zIndex: 40 - depth,
                filter: front ? 'none' : `brightness(${1 - depth * 0.16}) saturate(${1 - depth * 0.12})`,
                boxShadow: front
                  ? '0 26px 54px -18px rgba(0,0,0,0.85), 0 0 0 1px rgba(255,255,255,0.14) inset'
                  : '0 -6px 22px -6px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.10) inset',
                transition: 'transform 0.5s cubic-bezier(0.22,0.9,0.25,1), filter 0.4s ease, box-shadow 0.4s ease',
              }}
            >
              <img src="/carte_for_the_app.png" alt="OZAMA Card" className="w-full h-full object-cover" style={frozen ? { filter: 'grayscale(0.4)' } : {}} />
              <div className="absolute inset-0 flex flex-col justify-between" style={{ padding: '18px 20px' }}>
                {front ? (
                  <>
                    <div />
                    <div>
                      <p className="font-medium text-[10px] mb-[2px]" style={{ color: 'rgba(255,255,255,0.6)' }}>Card Number</p>
                      <p className="font-bold text-[15px] tracking-[2px]" style={{ color: '#FFFFFF' }}>
                        {showCardDetails && c?.last4 ? `•••• •••• •••• ${c.last4}` : '•••• •••• •••• ••••'}
                      </p>
                    </div>
                    <div className="flex justify-between items-end">
                      <div>
                        <p className="font-medium text-[10px] mb-[1px]" style={{ color: 'rgba(255,255,255,0.6)' }}>Cardholder</p>
                        <p className="font-bold text-[12px]" style={{ color: '#FFFFFF' }}>{showCardDetails ? (c?.cardName || 'OZAMA USER') : 'OZAMA USER'}</p>
                        <p className="font-medium text-[10px] mt-[5px] mb-[1px]" style={{ color: 'rgba(255,255,255,0.6)' }}>Expires</p>
                        <p className="font-bold text-[12px]" style={{ color: '#FFFFFF' }}>{showCardDetails ? (c?.expiryDate || 'MM/AA') : 'MM/AA'}</p>
                      </div>
                      <p className="font-bold text-[18px] tracking-[4px]" style={{ color: 'rgba(255,255,255,0.3)' }}>{getCardBrandLabel(c?.brand)}</p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="font-black text-[11px] tracking-[0.16em]" style={{ color: '#FFFFFF' }}>OZAMAPAY</span>
                      <span
                        className="font-bold text-[9px] uppercase tracking-[0.06em] px-[9px] py-[3px] rounded-full"
                        style={{
                          background: frozen ? 'rgba(239,68,68,.25)' : 'rgba(255,255,255,0.16)',
                          border: `1px solid ${frozen ? 'rgba(239,68,68,.45)' : 'rgba(255,255,255,0.24)'}`,
                          color: '#FFFFFF',
                        }}
                      >
                        {frozen ? 'BLOKE' : 'AKTIF'}
                      </span>
                    </div>
                    <div />
                  </>
                )}
              </div>
              {!front && (
                <div
                  style={{
                    position: 'absolute', left: 0, right: 0, bottom: 0, height: '55%', pointerEvents: 'none',
                    backdropFilter: 'blur(7px)', WebkitBackdropFilter: 'blur(7px)',
                    maskImage: 'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.95) 65%)',
                    WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.95) 65%)',
                  }}
                />
              )}
              {front && frozen && (
                <div className="absolute inset-0 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.35)' }}>
                  <Lock size={28} color="rgba(255,255,255,0.6)" />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {n > 1 && (
        <div className="flex items-center justify-center gap-[7px] mt-2">
          {cards.map((c, i) => (
            <button
              key={c.cardId ?? i}
              onClick={() => onSelectIndex(i)}
              style={{
                width: i === active ? 22 : 7, height: 7, borderRadius: 999, border: 'none', padding: 0,
                cursor: 'pointer', background: i === active ? '#FF7A00' : 'rgba(245,243,241,0.22)',
                transition: 'width 0.35s ease, background 0.35s ease',
              }}
            />
          ))}
        </div>
      )}
    </>
  );
}

function BusinessHoursNotice() {
  const status = isBusinessHours();
  const meta = {
    OPEN: { bg: 'rgba(34,197,94,0.12)', border: 'rgba(34,197,94,0.35)', color: '#22C55E', text: 'Nou disponib' },
    MESSAGE_ONLY: { bg: 'rgba(234,179,8,0.12)', border: 'rgba(234,179,8,0.35)', color: '#EAB308', text: 'Mesaj sèlman + Maintenance jodi a' },
    CLOSED: { bg: 'rgba(239,68,68,0.12)', border: 'rgba(239,68,68,0.35)', color: '#EF4444', text: 'Nou fèmen' },
  }[status];

  return (
    <div className="flex flex-col gap-1 mb-3">
      <span
        className="inline-flex items-center gap-[6px] self-start px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-[0.5px]"
        style={{ background: meta.bg, border: `1px solid ${meta.border}`, color: meta.color }}
      >
        {status === 'OPEN' && <CheckCircle2 size={12} color="#22C55E" />}
        {status === 'MESSAGE_ONLY' && (
          <span className="inline-flex items-center gap-[3px]">
            <MessageCircle size={12} color="#EAB308" />
            <Wrench size={12} color="#3B82F6" />
          </span>
        )}
        {status === 'CLOSED' && <XCircle size={12} color="#EF4444" />}
        {meta.text}
      </span>
      {status === 'CLOSED' && (
        <p className="text-[10px] font-medium" style={{ color: '#EF4444' }}>Demand ap trete pwochen jou ouvrab.</p>
      )}
    </div>
  );
}

const SCHEDULE_ICON_MAP: Record<'check' | 'message' | 'wrench', { Icon: any; color: string }> = {
  check: { Icon: CheckCircle2, color: '#22C55E' },
  message: { Icon: MessageCircle, color: '#EAB308' },
  wrench: { Icon: Wrench, color: '#3B82F6' },
};

export default function Dashboard() {
  const [activeTab, setActiveTab] = useState('home');
  const [user, setUser] = useState<any>(null);
  // Renaissance pricing — defo a se egzakteman ansyen konpòtman an (KYC $25/3375
  // HTG, kat "gratis") pandan GET /pricing poko reponn, oswa si flag la false.
  const [pricing, setPricing] = useState<{
    renaissancePricingEnabled: boolean;
    kycFeeHtg: number;
    kycFeeUsd: number;
    cardCreationFeeHtg: number;
    cardInitialBalanceUsd: number | null;
    isFounderFreeCard: boolean;
  }>({
    renaissancePricingEnabled: false,
    kycFeeHtg: 3375,
    kycFeeUsd: 25,
    cardCreationFeeHtg: 0,
    cardInitialBalanceUsd: null,
    isFounderFreeCard: false,
  });
  const [myBusinesses, setMyBusinesses] = useState<any>(null);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [cardActivity, setCardActivity] = useState<any[]>([]);
  // 15s poll (fetchData) must never wipe visible data on a single transient
  // failure — refs (not state) because the interval below closes over the
  // mount-time fetchData, so any state read inside it would be stale.
  const txFailCountRef = useRef(0);
  const hasLoadedTxRef = useRef(false);
  const cardFailCountRef = useRef(0);
  const hasLoadedCardsRef = useRef(false);

  // Merged, date-sorted feed for display only — `transactions` itself stays
  // wallet-only so the existing HTG ANTRE/SOTI aggregate math isn't affected.
  const displayFeed = useMemo(() => {
    const cardItems = cardActivity.map((c: any) => ({ ...c, createdAt: c.date }));
    return [...transactions, ...cardItems].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [transactions, cardActivity]);

  // Single source of truth for "does this row have a merchant, and what raw text
  // do we feed to parseMerchant/MerchantAvatar" — used by both the title text and
  // the icon, so they never disagree on whether a row is a merchant purchase.
  // Card recharges/creations (type 'CARD', old-style wallet rows with no `source`)
  // are NOT merchant purchases — their `description` is already a clean OZAMAPAY
  // string ("Recharge kat NFC $21 + frè sèvis...") and must not be run through
  // parseMerchant, which would try to (wrongly) extract a brand name from it.
  function txMerchantSource(t: any): { merchant: string | null; narrative: string | null } {
    if (t.source === 'CARD' && t.type === 'AUTHORIZATION') {
      return { merchant: t.merchant ?? null, narrative: t.narrative ?? null };
    }
    // Old-style wallet Transaction rows created before CardTransaction existed —
    // merchant detail is buried in description (e.g. "Visa — ANTHROPIC* ...").
    if (t.type === 'PAYMENT' && t.description) {
      return { merchant: null, narrative: t.description.replace(/^Visa\s*—\s*/, '') };
    }
    return { merchant: null, narrative: null };
  }

  function txDisplayTitle(t: any): string | null {
    if (t.source === 'CARD' && t.type === 'TOPUP') return 'Rechaj Kat';

    const { merchant, narrative } = txMerchantSource(t);
    if (merchant || narrative) return parseMerchant(merchant, narrative).displayName;

    // Card recharge/creation rows — description is already human-readable, no
    // merchant to clean up.
    if (t.type === 'CARD' && t.description) return t.description;

    return t.title ?? null;
  }
  const [isCardFrozen, setIsCardFrozen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [minLoadDone, setMinLoadDone] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [amount, setAmount] = useState('');
 

  const [myCards, setMyCards] = useState<any[]>([]);
  const [selectedCardIndex, setSelectedCardIndex] = useState(0);
  const virtualCard = myCards[selectedCardIndex] ?? null;
  // Patch the currently-selected card in place (freeze/unfreeze status,
  // secret-details fill-in, live balance sync) without touching the others.
  const updateVirtualCard = (updater: (prev: any) => any) => {
    setMyCards((prev) => {
      if (selectedCardIndex < 0 || selectedCardIndex >= prev.length) return prev;
      const copy = [...prev];
      copy[selectedCardIndex] = updater(copy[selectedCardIndex]);
      return copy;
    });
  };
  const [selectedCreateProvider, setSelectedCreateProvider] = useState<'STROWALLET_NFC' | 'BSICARDS_MASTERCARD_EUR'>('STROWALLET_NFC');
  const [showAddCardFlow, setShowAddCardFlow] = useState(false);
  const [showCardDetails, setShowCardDetails] = useState<boolean>(false);
  const [secretDetailsLoading, setSecretDetailsLoading] = useState(false);
  const [secretDetailsFailed, setSecretDetailsFailed] = useState(false);
  const [cardFetchError, setCardFetchError] = useState(false);
  // GET /v1/cards/my-cards se sous verite a — tank premye apèl la poko fini
  // (echwe oswa reyisi), nou pa ka konkli "kliyan pa gen kat" (sa ta bay yon
  // "flash" fòm kreyasyon pou kliyan ki gen kat aktif deja si premye fetch la
  // echwe/pran tan).
  const [cardsFetchAttempted, setCardsFetchAttempted] = useState(false);
  const [cardRetryLoading, setCardRetryLoading] = useState(false);
  const [cardCreateLoading, setCardCreateLoading] = useState(false);
  const [selectedMethod, setSelectedMethod] = useState('moncash');
  const [topUpAmount, setTopUpAmount] = useState('');
  const [topUpType, setTopUpType] = useState<'AUTOMATIC' | 'MANUAL'>('AUTOMATIC');
  const [topupNote, setTopupNote] = useState('');
  const [mccPaymentUrl, setMccPaymentUrl] = useState<string | null>(null);
  const [mccInitialBalance, setMccInitialBalance] = useState(0);
  const [mccStatus, setMccStatus] = useState<'idle' | 'pending' | 'success' | 'error'>('idle');
  const [mccError, setMccError] = useState('');
  const mccPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [usdtDepositAddress, setUsdtDepositAddress] = useState<{ address: string; network: string } | null>(null);
  const [usdtAddressLoading, setUsdtAddressLoading] = useState(false);
  const [usdtAddressError, setUsdtAddressError] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawMethod, setWithdrawMethod] = useState('');
  const [withdrawAccountInfo, setWithdrawAccountInfo] = useState('');
  const [withdrawFullName, setWithdrawFullName] = useState('');
  const [withdrawBankCurrency, setWithdrawBankCurrency] = useState<'HTG' | 'USD'>('HTG');
  const [withdrawBankDetails, setWithdrawBankDetails] = useState('');
  const [pin, setPin] = useState('');
  
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'success' | 'warning' } | null>(null);
  const [toastFading, setToastFading] = useState(false);
  const [showSecurityCard, setShowSecurityCard] = useState(false);
  const [cardCreateAmount, setCardCreateAmount] = useState('3');
  const [cardConfirmContext, setCardConfirmContext] = useState<{
    source: 'main' | 'add';
    provider: 'STROWALLET_NFC' | 'BSICARDS_MASTERCARD_EUR';
    amountUsd: number;
  } | null>(null);
  const [rechargeAmount, setRechargeAmount] = useState('');
  const [showRechargeModal, setShowRechargeModal] = useState(false);
  const [rechargeLoading, setRechargeLoading] = useState(false);
  const [topupLoading, setTopupLoading] = useState(false);
  const [showRates, setShowRates] = useState(false);
  const [showMoncashGuide, setShowMoncashGuide] = useState(true);
 
  const [financeType, setFinanceType] = useState<'BUY' | 'SELL'>('BUY');
  const [financeDetails, setFinanceDetails] = useState({
    email: '', tag: '', amount: '', currency: 'USD', gameId: '', gamePack: ''
  });
  const [selectedFinanceService, setSelectedFinanceService] = useState<any>(null);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [financeReceipt, setFinanceReceipt] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const financeFileInputRef = useRef<HTMLInputElement>(null);
  const [financeLoading, setFinanceLoading] = useState(false);
  const [exchangeRate, setExchangeRate] = useState<number>(135);
  const [eurExchangeRate, setEurExchangeRate] = useState<number>(152);

  // Live total pou kreyasyon kat StroWallet — menm kalkil ak backend
  // (strowallet.service.ts), rekalkile a chak chanjman nan cardCreateAmount.
  const cardCreateAmountNum = Number(cardCreateAmount) || 0;
  const cardCreateBaseUsd = pricing.cardInitialBalanceUsd ?? 3;
  const cardCreateTopUpUsd = Math.max(0, cardCreateAmountNum - cardCreateBaseUsd);
  const cardCreateTopUpHtg = cardCreateTopUpUsd > 0 ? Math.ceil(cardCreateTopUpUsd * exchangeRate) : 0;
  const cardCreateTotalHtg = !pricing.renaissancePricingEnabled
    ? Math.ceil(cardCreateAmountNum * exchangeRate)
    : pricing.isFounderFreeCard
      ? 0
      : pricing.cardCreationFeeHtg + cardCreateTopUpHtg;

  // --- NEW KYC STATES ---
  const [showKycForm, setShowKycForm] = useState(false);
  const [kycLoading, setKycLoading] = useState(false);
  
  const [kycData, setKycData] = useState({
    firstName: '',
    lastName: '',
    dateOfBirth: '',
    phoneNumber: '',
    idType: 'PASSPORT',
    idNumber: '',
    line1: '',
    city: '',
    state: '',
    zipCode: '',
    country: 'HT',
  });
  
  const [idCardFile, setIdCardFile] = useState<File | null>(null);
  const [userPhotoFile, setUserPhotoFile] = useState<File | null>(null);

  // 28/11/2026 — Parcours KYC aligné sur le mobile : Sumsub est l'unique
  // parcours. Lien demandé à l'affichage de l'écran KYC, ouvert en nouvel onglet.
  const [sumsubUrl, setSumsubUrl] = useState<string | null>(null);
  const [sumsubLinkLoading, setSumsubLinkLoading] = useState(false);
  const [sumsubLinkError, setSumsubLinkError] = useState(false);

  const idCardInputRef = useRef<HTMLInputElement>(null);
  const userPhotoInputRef = useRef<HTMLInputElement>(null);
  const profilePhotoInputRef = useRef<HTMLInputElement>(null);
  const [profilePhoto, setProfilePhoto] = useState<string | null>(null);
  const [profilePhotoUploading, setProfilePhotoUploading] = useState(false);

  const [showNotifications, setShowNotifications] = useState(false);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  // Kòd OTP kat vityèl (StroWallet webhook otp.code) — popup ki parèt lè yon
  // machann mande yon kòd otorizasyon. seenOtpNotifIds anpeche popup la
  // reparèt pou menm notifikasyon an chak poll 15s.
  const [cardOtp, setCardOtp] = useState<{ code: string; last4?: string; expiresInSeconds: number } | null>(null);
  const seenOtpNotifIds = useRef<Set<string>>(new Set());

  // Profile editing
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editProfileLoading, setEditProfileLoading] = useState(false);
  // Lo L6b — OTP pou chanjman telefòn (PATCH /user/profile → 202)
  const [phoneOtpChallenge, setPhoneOtpChallenge] = useState<string | null>(null);
  const [phoneOtpCode, setPhoneOtpCode] = useState('');
  const [phoneOtpLoading, setPhoneOtpLoading] = useState(false);

  // QR modal
  const [showQrModal, setShowQrModal] = useState(false);

  // Send money bottom-sheet modal
  const [showSendModal, setShowSendModal] = useState(false);
  const [showPin, setShowPin] = useState(false);

  // Onboarding tour
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState(0);

  // Gift cards
  const [gcProducts, setGcProducts] = useState<any[]>([]);
  const [gcLoading, setGcLoading] = useState(false);
  const [gcUnavailable, setGcUnavailable] = useState(false);
  const [gcSelectedBrand, setGcSelectedBrand] = useState<string | null>(null);
  const [gcSelectedDenom, setGcSelectedDenom] = useState<number | null>(null);
  const [gcOrders, setGcOrders] = useState<any[]>([]);
  const [gcSection, setGcSection] = useState<'gifts' | 'history'>('gifts');
  // Profile PIN form
  const [profilePinValue, setProfilePinValue] = useState('');
  const [profilePinVisible, setProfilePinVisible] = useState(false);
  const [profilePinLoading, setProfilePinLoading] = useState(false);

 const backendUrl =
  process.env.NEXT_PUBLIC_BACKEND_URL ||
  'http://localhost:10000';// IP Backend ou a

  const { colors, glass, isDark } = useTheme();
  const accentMuted = isDark ? '#FF7A001A' : '#FF7A0033';
  const router = useRouter();

  const fetchSecretDetails = async () => {
    // NÒT: secureEmbedUrl (BSICards) PA antre nan chèk sa a espre — authToken
    // li a ekspire nan 2 minit, kidonk chak klik sou "Wè Info" dwe refè yon
    // apèl backend fre, pa reyitilize yon ansyen URL an kachèt.
    if (virtualCard?.cardNumber || virtualCard?.cardNumberUrl) { setShowCardDetails(true); return; }
    setSecretDetailsFailed(false);
    setSecretDetailsLoading(true);
    setShowCardDetails(true);
    try {
      const token = localStorage.getItem('token');
      const res = await fetch(`${backendUrl}/v1/cards/secret-details`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardId: virtualCard?.cardId }),
      });
      const data = await res.json();
      if (res.ok) {
        updateVirtualCard((prev: any) => ({
          ...prev,
          cardNumber: data.cardNumber,
          cvv: data.cvv,
          cardNumberUrl: data.cardNumberUrl,
          cvvUrl: data.cvvUrl,
          expiryDate: data.expiryDate,
          cardName: data.cardName,
          balance: data.balance,
          last4: data.last4,
          secureEmbedUrl: data.secureEmbedUrl,
        }));
      } else {
        setSecretDetailsFailed(true);
      }
    } catch {
      setSecretDetailsFailed(true);
    } finally {
      setSecretDetailsLoading(false);
    }
  };

  const paymentMethods = [
    { id: 'zelle', label: 'Zelle', img: 'zelle.png', info: "786 868 6782", name: "Ralph Olivier Greffin" },
    { id: 'cashapp', label: 'CashApp', img: 'cashapp.png', info: "$Pascoue93", name: "Ralph Olivier Greffin" },
    { id: 'moncash', label: 'MonCash', img: 'moncash.png', info: "+509 48 08 87 15", name: "Ralph Olivier Greffin" },
    { id: 'natcash', label: 'NatCash', img: 'natcash.png', info: "55187047", name: "Ralph Olivier Greffin" },
    { id: 'bank', label: 'Capital Bank', img: 'capitalbank.png', info: "1920222", name: "Ralph Olivier Greffin" },
    { id: 'usdt', label: 'USDT', img: 'usdt.png', info: PAYMENT_INFO.usdt.acc, name: "Adrès USDT TRC20" }
  ];
  const INTL_METHODS = ['zelle', 'cashapp', 'meru', 'bank', 'usdt'];
  const topupIsIntl = INTL_METHODS.includes(selectedMethod.toLowerCase());
  const withdrawIsIntl = INTL_METHODS.includes(withdrawMethod.toLowerCase());
  const topupHTG = topupIsIntl ? Math.round(Number(topUpAmount) * exchangeRate) : Number(topUpAmount);
  const withdrawHTG = withdrawIsIntl ? Math.round(Number(withdrawAmount) * exchangeRate) : Number(withdrawAmount);
 
  const showToast = (message: string, type: 'error' | 'success' | 'warning' = 'error') => {
    setToastFading(false);
    setToast({ message, type });
    setTimeout(() => setToastFading(true), 3600);
    setTimeout(() => setToast(null), 4000);
  };

  const closeToast = () => {
    setToastFading(true);
    setTimeout(() => { setToast(null); setToastFading(false); }, 350);
  };
 
  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    showToast("Kopye ak siksè!", "success");
  };

  const toErrorMsg = (msg: any, fallback = 'Erè'): string => {
    if (!msg) return fallback;
    if (typeof msg === 'string') return msg;
    if (Array.isArray(msg)) return msg.join(', ');
    return JSON.stringify(msg);
  };

  // Rele apre konfimasyon nan CardCreationConfirmSheet (oswa dirèkteman pou
  // BSICards EUR, ki pa gen rekap pri — "ne rien changer" pou provider sa a).
  const executeCardCreation = async (
    provider: 'STROWALLET_NFC' | 'BSICARDS_MASTERCARD_EUR',
    amt: number,
    source: 'main' | 'add',
  ) => {
    if (cardCreateLoading) return;
    setCardCreateLoading(true);
    try {
      const token = localStorage.getItem('token');
      const currentBackendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || backendUrl;
      const res = await fetch(`${currentBackendUrl}/v1/cards/create`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, amount_usd: amt }),
      });
      const contentType = res.headers.get('content-type');
      if (res.ok && contentType?.includes('application/json')) {
        setCardConfirmContext(null);
        if (source === 'add') {
          setShowAddCardFlow(false);
          setSelectedCardIndex(myCards.length);
        }
        await fetchData();
      } else {
        const errorData = contentType?.includes('application/json') ? await res.json() : null;
        alert(toErrorMsg(errorData?.message, 'Erè pandan kreyasyon kat la.'));
      }
    } catch (err) {
      alert('Sèvè a pa ka jwenn requete a.');
    } finally {
      setCardCreateLoading(false);
    }
  };

  const timeAgo = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const m = Math.floor(diff / 60000);
    if (m < 1) return 'Kounye a';
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h`;
    return `${Math.floor(h / 24)}j`;
  };

  const handleMarkAllRead = async () => {
    const token = localStorage.getItem('token');
    if (!token) return;
    await fetch(`${backendUrl}/wallet/notifications/read-all`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
    setUnreadCount(0);
  };

  const handleEditProfile = async () => {
    const token = localStorage.getItem('token');
    if (!token) return;
    setEditProfileLoading(true);
    try {
      const res = await fetch(`${backendUrl}/user/profile`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: editName.trim(), phone: editPhone.trim() }),
      });
      const data = await res.json();
      if (res.status === 202 && data?.requiresOtp) {
        // Lo L6b — chanjman telefòn mande konfimasyon OTP anvan li aplike.
        setPhoneOtpChallenge(data.challengeToken);
        showToast('Nou voye yon kòd nan email ou pou konfime nouvo telefòn ou', 'success');
      } else if (res.ok) {
        setUser((prev: any) => ({ ...prev, name: editName.trim(), phone: editPhone.trim() }));
        setIsEditingProfile(false);
        showToast('Pwofil mete ajou ✓', 'success');
      } else {
        showToast(data.message || 'Erè pandan mete ajou a', 'error');
      }
    } catch {
      showToast('Erè rezo', 'error');
    } finally {
      setEditProfileLoading(false);
    }
  };

  const handleConfirmPhoneOtp = async () => {
    const token = localStorage.getItem('token');
    if (!token || !phoneOtpChallenge) return;
    if (!/^\d{6}$/.test(phoneOtpCode.trim())) {
      showToast('Kòd la dwe 6 chif', 'error');
      return;
    }
    setPhoneOtpLoading(true);
    try {
      const res = await fetch(`${backendUrl}/auth/otp/verify`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          purpose: 'change_phone',
          code: phoneOtpCode.trim(),
          challengeToken: phoneOtpChallenge,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setUser((prev: any) => ({ ...prev, name: editName.trim(), phone: data.phone || editPhone.trim() }));
        setPhoneOtpChallenge(null);
        setPhoneOtpCode('');
        setIsEditingProfile(false);
        showToast('Telefòn ou chanje ak siksè ✓', 'success');
      } else {
        showToast(data.message || 'Kòd envalid', 'error');
      }
    } catch {
      showToast('Erè rezo', 'error');
    } finally {
      setPhoneOtpLoading(false);
    }
  };

  const handleCancelPhoneOtp = () => {
    setPhoneOtpChallenge(null);
    setPhoneOtpCode('');
  };

  const handleSavePin = async () => {
    if (profilePinValue.length < 4 || profilePinValue.length > 6) {
      showToast('PIN dwe gen 4 a 6 chif.', 'error');
      return;
    }
    setProfilePinLoading(true);
    const token = localStorage.getItem('token');
    try {
      const res = await fetch(`${backendUrl}/user/change-pin`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPin: profilePinValue }),
      });
      const data = await res.json();
      if (res.ok) {
        showToast('PIN mete ajou ak siksè.', 'success');
        setProfilePinValue('');
        setUser((prev: any) => prev ? { ...prev, transactionPin: '****' } : prev);
      } else {
        showToast(data.message || 'Chanjman PIN echwe.', 'error');
      }
    } catch {
      showToast('Erè rezo', 'error');
    } finally {
      setProfilePinLoading(false);
    }
  };

  const handleProfilePhotoUpload = async (file: File) => {
    const token = localStorage.getItem('token');
    if (!token || !file) return;
    setProfilePhotoUploading(true);
    try {
      const formData = new FormData();
      formData.append('photo', file);
      const res = await fetch(`${backendUrl}/user/profile-photo`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const data = await res.json();
      if (res.ok && data.photoUrl) {
        setProfilePhoto(data.photoUrl);
        showToast('Foto pwofil mete ajou ✓', 'success');
      } else {
        showToast(data.message || 'Erè pandan upload foto a', 'error');
      }
    } catch {
      showToast('Erè rezo pandan upload foto a', 'error');
    } finally {
      setProfilePhotoUploading(false);
    }
  };
 
  const calculateFees = (amt: string, rate: number = 0.02) => {
    const val = parseFloat(amt) || 0;
    const fee = val * rate;
    return { 
        fee: fee.toFixed(2), 
        total: (val + fee).toFixed(2),
        totalWithdraw: (val - fee).toFixed(2)
    };
  };
 
  const fetchData = async () => {
    try {
      const localToken = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
      if (!localToken) {
        setLoading(false);
        return;
      }

      const headers = { Authorization: `Bearer ${localToken}` };
      const API_BASE = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:10000";

      const [txRes, meRes, rateRes, notifRes, cardRes, bizRes, cardHistoryRes, pricingRes] = await Promise.all([
        fetch(`${API_BASE}/wallet/transactions?limit=5`, { headers }).catch(() => null),
        fetch(`${API_BASE}/auth/me`, { headers }).catch(() => null),
        fetch(`${API_BASE}/rates`).catch(() => null),
        fetch(`${API_BASE}/wallet/notifications`, { headers }).catch(() => null),
        fetch(`${API_BASE}/v1/cards/my-cards`, { headers: { Authorization: `Bearer ${localToken}` } }).catch(() => null),
        fetch(`${API_BASE}/business/me`, { headers }).catch(() => null),
        fetch(`${API_BASE}/v1/cards/history`, { headers }).catch(() => null),
        fetch(`${API_BASE}/pricing`, { headers }).catch(() => null),
      ]);

      if (pricingRes?.ok) {
        const pricingData = await pricingRes.json().catch(() => null);
        if (pricingData) setPricing(pricingData);
      }

      if (meRes && meRes.status === 401) {
        // /auth/me is the definitive session check — a valid token never gets
        // 401 here. Without this, the 15s poll below would keep hammering
        // the API with the same expired token forever.
        signOut();
        return;
      }

      const [txData, meData, ratesData, notifData, bizData, cardHistoryData] = await Promise.all([
        txRes?.ok ? txRes.json().catch(() => null) : null,
        meRes?.ok ? meRes.json().catch(() => null) : null,
        rateRes?.ok ? rateRes.json().catch(() => null) : null,
        notifRes?.ok ? notifRes.json().catch(() => null) : null,
        bizRes?.ok ? bizRes.json().catch(() => null) : null,
        cardHistoryRes?.ok ? cardHistoryRes.json().catch(() => null) : null,
      ]);

      // /v1/cards/history merges CardTransaction (StroWallet card activity) with
      // wallet Transaction rows; only the CARD-sourced ones are new here — wallet
      // rows are already covered by the /wallet/transactions fetch above, and we
      // don't want to touch the existing HTG-only aggregate math that reads `transactions`.
      setCardActivity(Array.isArray(cardHistoryData) ? cardHistoryData.filter((t: any) => t.source === 'CARD') : []);

      // Kat vityèl yo trete apa: yon echèk rezo/500 pa dwe konfonn ak yon
      // repons 200 ki konfime (DB) itilizatè a pa gen kat.
      let cardsData: any[] = [];
      let cardFetchFailed = false;
      if (cardRes && cardRes.ok) {
        try {
          const raw = await cardRes.json();
          cardsData = Array.isArray(raw) ? raw : (raw ? [raw] : []);
        } catch {
          cardFetchFailed = true;
        }
      } else {
        cardFetchFailed = true;
      }
      if (cardFetchFailed) {
        cardFailCountRef.current += 1;
        // Premye tantativ (pa gen done konfime ankò): yon sèl echèk ase pou
        // montre eta erè a — nou pa ka konkli "pa gen kat" san konfimasyon.
        // Yon fwa nou gen done konfime, mande 2 echèk KONSEKITIF anvan nou
        // kache kat kliyan an dèyè yon erè (evite flash sou yon senp blip
        // rezo pandan poll 15s la — menm apwòch ak HealthService bò backend).
        if (!hasLoadedCardsRef.current || cardFailCountRef.current >= 2) {
          setCardFetchError(true);
        }
      } else {
        cardFailCountRef.current = 0;
        hasLoadedCardsRef.current = true;
        setCardFetchError(false);
      }
      setCardsFetchAttempted(true);

      setMyBusinesses(bizData);

      const txFetchFailed = !(txRes && txRes.ok);
      if (txFetchFailed) {
        txFailCountRef.current += 1;
        // Menm apwòch ak kat yo: pa efase istorik tranzaksyon ki deja afiche
        // a sou yon sèl echèk poll ki echwe — mande 2 konsekitif si nou gen
        // done konfime deja.
        if (!hasLoadedTxRef.current || txFailCountRef.current >= 2) {
          setTransactions([]);
        }
      } else {
        txFailCountRef.current = 0;
        hasLoadedTxRef.current = true;
        setTransactions(Array.isArray(txData?.data) ? txData.data : []);
      }

      if (meData) {
        setUser(meData);
        if (meData.photoUrl) setProfilePhoto(meData.photoUrl);
        localStorage.setItem('user', JSON.stringify(meData));
        if (
          !localStorage.getItem('ozama_onboarded') &&
          Number(meData.wallet?.balance || 0) === 0 &&
          !meData.kyc
        ) {
          setShowOnboarding(true);
        }
      }

      if (ratesData) {
        const rate = Array.isArray(ratesData) ? ratesData.find((r: any) => r.key === 'USD_HTG')?.value : ratesData.value;
        setExchangeRate(Number(rate || 135));
        const eurRate = Array.isArray(ratesData) ? ratesData.find((r: any) => r.key === 'EUR_HTG')?.value : null;
        if (eurRate) setEurExchangeRate(Number(eurRate));
      }

      if (Array.isArray(notifData)) {
        setNotifications(notifData);
        setUnreadCount(notifData.filter((n: any) => !n.isRead).length);

        const otpNotif = notifData.find(
          (n: any) => n.title === 'Kòd otorizasyon rive' && !seenOtpNotifIds.current.has(n.id)
        );
        if (otpNotif) {
          seenOtpNotifIds.current.add(otpNotif.id);
          fetch(`${API_BASE}/v1/cards/otp`, { headers })
            .then(r => (r.ok ? r.json() : null))
            .then(otp => { if (otp?.code) setCardOtp(otp); })
            .catch(() => {});
        }
      }

      if (!cardFetchFailed) {
        setMyCards((prevCards) => cardsData.map((cd: any) => {
          const prev = prevCards.find((p: any) => p.cardId === cd.cardId);
          return {
            ...cd,
            cardNumber: prev?.cardNumber,
            cvv: prev?.cvv,
            cardNumberUrl: prev?.cardNumberUrl,
            cvvUrl: prev?.cvvUrl,
            secureEmbedUrl: prev?.secureEmbedUrl,
            expiryDate: prev?.expiryDate,
            cardName: prev?.cardName || cd?.cardName,
            last4: prev?.last4 || cd?.last4,
          };
        }));
        setSelectedCardIndex((prevIdx) => (prevIdx < cardsData.length ? prevIdx : 0));
      }

    } catch (e) {
      console.error("SYNC ERROR:", e);
    } finally {
      setLoading(false);
    }
  };

  // Retry the CARD fetch only — not the full 7-endpoint fetchData(). The old
  // code called fetchData() here, so every "ESEYE ANKÒ" click re-hit every
  // poll endpoint (including /wallet/transactions, unrelated to the card
  // error being retried). Combined with the 15s auto-poll already hitting
  // the same routes, repeated clicks during an outage were enough to trip
  // the per-route rate limit (100 req/60s) on /v1/cards/my-cards AND
  // /wallet/transactions — a self-inflicted "retry storm" that kept both
  // stuck in the error state long after the real blip had passed.
  const refreshCards = async () => {
    const localToken = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    if (!localToken) return;
    const API_BASE = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:10000";

    let cardFetchFailed = false;
    let cardsData: any[] = [];
    try {
      const cardRes = await fetch(`${API_BASE}/v1/cards/my-cards`, { headers: { Authorization: `Bearer ${localToken}` } });
      if (cardRes.status === 401) { signOut(); return; }
      if (cardRes.ok) {
        const raw = await cardRes.json();
        cardsData = Array.isArray(raw) ? raw : (raw ? [raw] : []);
      } else {
        cardFetchFailed = true;
      }
    } catch {
      cardFetchFailed = true;
    }

    if (cardFetchFailed) {
      cardFailCountRef.current += 1;
      if (!hasLoadedCardsRef.current || cardFailCountRef.current >= 2) {
        setCardFetchError(true);
      }
    } else {
      cardFailCountRef.current = 0;
      hasLoadedCardsRef.current = true;
      setCardFetchError(false);
      setMyCards((prevCards) => cardsData.map((cd: any) => {
        const prev = prevCards.find((p: any) => p.cardId === cd.cardId);
        return {
          ...cd,
          cardNumber: prev?.cardNumber,
          cvv: prev?.cvv,
          cardNumberUrl: prev?.cardNumberUrl,
          cvvUrl: prev?.cvvUrl,
          secureEmbedUrl: prev?.secureEmbedUrl,
          expiryDate: prev?.expiryDate,
          cardName: prev?.cardName || cd?.cardName,
          last4: prev?.last4 || cd?.last4,
        };
      }));
      setSelectedCardIndex((prevIdx) => (prevIdx < cardsData.length ? prevIdx : 0));
    }
    setCardsFetchAttempted(true);
  };

  const handleCardRetry = async () => {
    setCardRetryLoading(true);
    try {
      await refreshCards();
    } finally {
      setCardRetryLoading(false);
    }
  };

  const handleFinanceSubmit = async () => {
    if (!selectedFinanceService || !financeDetails.amount || Number(financeDetails.amount) <= 0) {
      showToast('Tanpri antre yon montan valid', 'error');
      return;
    }
    if (financeType === 'BUY' && !financeReceipt) {
      showToast('Ou dwe upload prèv peman ou anvan soumèt', 'error');
      return;
    }

    setFinanceLoading(true);
    const token = localStorage.getItem('token');
    try {
      const details = JSON.stringify({
        mode: financeType,
        service: selectedFinanceService.id,
        email: financeDetails.email,
        gameId: financeDetails.gameId,
        gamePack: financeDetails.gamePack,
        currency: selectedFinanceService.id === 'usdt' ? 'USDT' : 'USD',
      });

      const formData = new FormData();
      formData.append('serviceType', selectedFinanceService.id.toUpperCase());
      formData.append('amount', financeDetails.amount);
      formData.append('details', details);
      if (financeReceipt) formData.append('proofImage', financeReceipt);

      const res = await fetch(`${backendUrl}/wallet/finance-request`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      const data = await res.json();
      if (res.ok) {
        showToast('Demann ou an voye avèk siksè! Admin ap revize li.', 'success');
        setSelectedFinanceService(null);
        setFinanceReceipt(null);
        setFinanceDetails({ email: '', tag: '', amount: '', currency: 'USD', gameId: '', gamePack: '' });
        setFinanceType('BUY');
      } else {
        showToast(data.message || 'Erè pandan soumisyon an', 'error');
      }
    } catch {
      showToast('Sèvè a pa reponn. Verifye koneksyon ou.', 'error');
    } finally {
      setFinanceLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => setMinLoadDone(true), 1000);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const savedUser = localStorage.getItem('user');
    if (savedUser) {
      setUser(JSON.parse(savedUser));
      fetchData();
    } else {
      signOut();
    }
    // 25s (was 15s) — cuts baseline poll load ~40% across all 7 endpoints,
    // more headroom under the per-route rate limit (100 req/60s/IP).
    const interval = setInterval(fetchData, 25000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') fetchData(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  useEffect(() => {
    if (!cardOtp) return;
    const tick = setInterval(() => {
      setCardOtp(prev => (prev && prev.expiresInSeconds > 1 ? { ...prev, expiresInSeconds: prev.expiresInSeconds - 1 } : null));
    }, 1000);
    return () => clearInterval(tick);
  }, [cardOtp]);

  useEffect(() => {
    if (activeTab === 'profile') {
      fetchData();
    }
    if (activeTab === 'topup' && !usdtDepositAddress && !usdtAddressLoading) {
      fetchUsdtDepositAddress();
    }
    if (activeTab === 'giftcards' && gcProducts.length === 0) {
      const token = localStorage.getItem('token');
      if (!token) return;
      setGcLoading(true);
      Promise.all([
        fetch(`${backendUrl}/giftcards/products`, { headers: { Authorization: `Bearer ${token}` } }),
        fetch(`${backendUrl}/giftcards/orders`, { headers: { Authorization: `Bearer ${token}` } }),
      ]).then(async ([productsRes, ordersRes]) => {
        if (productsRes.status === 401 || ordersRes.status === 401) { signOut(); return; }
        setGcUnavailable(productsRes.status === 503);
        const [products, orders] = await Promise.all([
          productsRes.ok ? productsRes.json() : null,
          ordersRes.ok ? ordersRes.json() : null,
        ]);
        setGcProducts(Array.isArray(products?.content) ? products.content : (Array.isArray(products) ? products : []));
        setGcOrders(Array.isArray(orders) ? orders : []);
      }).catch(() => {}).finally(() => setGcLoading(false));
    }
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'home') return;
    const observer = new IntersectionObserver(
      (entries) => entries.forEach(e => {
        if (e.isIntersecting) {
          (e.target as HTMLElement).classList.add('tx-visible');
          observer.unobserve(e.target);
        }
      }),
      { threshold: 0.1, rootMargin: '0px 0px -10px 0px' }
    );
    document.querySelectorAll('.tx-item').forEach((el, i) => {
      (el as HTMLElement).style.transitionDelay = `${i * 0.07}s`;
      observer.observe(el);
    });
    return () => observer.disconnect();
  }, [transactions, activeTab]);

  const fetchUsdtDepositAddress = () => {
    const token = localStorage.getItem('token');
    if (!token) return;
    setUsdtAddressLoading(true);
    setUsdtAddressError('');
    fetch(`${backendUrl}/wallet/deposit-address`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(data => setUsdtDepositAddress({ address: data.address, network: data.network }))
      .catch(() => setUsdtAddressError('Nou pa t kapab chaje adrès USDT ou. Eseye ankò.'))
      .finally(() => setUsdtAddressLoading(false));
  };

  const handlePaymentLogic = async (moncashTab?: Window | null) => {
  if (!topUpAmount || Number(topUpAmount) <= 0) {
    showToast('Antre yon montan valid', 'error');
    if (moncashTab) moncashTab.close();
    return;
  }
  if (!selectedMethod) {
    showToast('Chwazi yon mwayen peman', 'error');
    if (moncashTab) moncashTab.close();
    return;
  }
  if (topUpType === 'MANUAL' && !receipt) {
    showToast('Upload reçu peman ou anvan ou soumèt', 'error');
    if (moncashTab) moncashTab.close();
    return;
  }

  const token =
    localStorage.getItem('token');

  if (!token) {
    showToast('Sesyon ou ekspire. Tanpri rafrechi paj la epi konekte ankò pou soumèt demann ou an.', 'error');
    if (moncashTab) moncashTab.close();
    return;
  }

  // 🔥 Agent ID récupéré localement
  const agentId =
    localStorage.getItem(
      'ozama_agent_id',
    );

  setTopupLoading(true);
  try {
    if (selectedMethod === 'moncash' && topUpType === 'AUTOMATIC') {
      setMccStatus('pending');
      setMccError('');
      try {
        // feat/bazik-deposits (staging) — bascule contrôlée par MONCASH_GATEWAY
        // côté backend. En prod la valeur reste "moncashconnect" (défaut),
        // donc ce fetch échoue silencieusement vers le même comportement
        // qu'avant si la route n'existe pas / l'env var est absente.
        let initiatePath = 'moncashconnect/initiate';
        try {
          const gwRes = await fetch(`${backendUrl}/payments/gateway`);
          if (gwRes.ok) {
            const gw = await gwRes.json();
            if (gw.moncash === 'bazik') initiatePath = 'bazik/initiate';
          }
        } catch {}

        const res = await fetch(`${backendUrl}/payments/${initiatePath}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ amount: topupHTG }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || 'Erè');

        const freshMeRes = await fetch(`${backendUrl}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
        const freshMe = freshMeRes.ok ? await freshMeRes.json() : null;
        const initialBal = Number(freshMe?.wallet?.balance ?? user?.wallet?.balance ?? 0);
        setMccInitialBalance(initialBal);
        setMccPaymentUrl(data.paymentUrl);

        if (moncashTab && !moncashTab.closed) {
          moncashTab.location.href = data.paymentUrl;
        } else {
          window.location.href = data.paymentUrl;
        }

        if (mccPollRef.current) clearInterval(mccPollRef.current);
        const deadline = Date.now() + 10 * 60 * 1000;
        mccPollRef.current = setInterval(async () => {
          if (Date.now() > deadline) {
            clearInterval(mccPollRef.current!);
            setMccPaymentUrl(null);
            setMccStatus('error');
            setMccError('Nou pa t detekte peman an nan 10 minit. Verifye si ou konfime l sou MonCash, oswa eseye ankò.');
            return;
          }
          try {
            const t = localStorage.getItem('token');
            const r = await fetch(`${backendUrl}/auth/me`, { headers: { Authorization: `Bearer ${t}` } });
            if (r.ok) {
              const fresh = await r.json();
              const newBal = Number(fresh?.wallet?.balance ?? 0);
              if (newBal > initialBal) {
                clearInterval(mccPollRef.current!);
                setMccPaymentUrl(null);
                setMccStatus('success');
                setUser(fresh);
                setTopUpAmount('');
                setToast({ message: `Depot konfime! +${(newBal - initialBal).toLocaleString()} HTG ✅`, type: 'success' });
                fetchData();
              }
            }
          } catch {}
        }, 10000);
      } catch {
        if (moncashTab) { try { moncashTab.close(); } catch {} }
        setMccStatus('error');
        setMccError('Erè koneksyon ak sèvè MonCash. Eseye ankò.');
        setToast({ message: 'Erè koneksyon ak sèvè MonCash', type: 'error' });
      }
    } else {
      try {
        const formData = new FormData();
        formData.append('method', selectedMethod.toUpperCase());
        formData.append('amount', topUpAmount);
        if (agentId) formData.append('agentId', agentId);
        if (receipt) formData.append('receipt', receipt);

        const res = await fetch(
          `${backendUrl}/wallet/topup`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: formData,
          },
        );

        if (res.ok) {
          setToast({
            message: `Demann ${selectedMethod} voye! Tann admin konfime l. ✅`,
            type: 'success',
          });
          setTopUpAmount('');
          setReceipt(null);
          fetchData();
        } else if (res.status === 401) {
          // Distinguished from the generic branch below: a raw "Unauthorized"
          // toast here reads as "the deposit failed" when what actually
          // happened is the request never reached the server logic at all
          // (JwtAuthGuard rejects auth before the controller runs) — tell the
          // user what to actually do instead of showing the backend's bare
          // 401 text. Form state (amount/receipt) is intentionally left
          // untouched so they don't have to redo the upload after logging in.
          setToast({
            message: 'Sesyon ou ekspire. Tanpri rafrechi paj la epi konekte ankò, apre sa reeseye soumèt demann ou an.',
            type: 'error',
          });
        } else {
          const data = await res.json().catch(() => ({}));
          setToast({ message: data.message || 'Erè nan voye demann manuel la', type: 'error' });
        }
      } catch (e) {
        setToast({
          message: "Erè nan voye demann manuel la",
          type: 'error',
        });
      }
    }
  } finally {
    setTopupLoading(false);
  }
};
 
  const handleSendMoney = async (
  recipientId: string,
  value: string,
  pin: string,
) => {
  try {
    if (!recipientId || !value || !pin) {
      alert('Ranpli tout chan yo');
      return;
    }

    if (pin.length !== 4) {
      alert('PIN dwe gen 4 chif');
      return;
    }

    setLoading(true);

    const token =
      localStorage.getItem('token');

    const response = await fetch(
      `${backendUrl}/wallet/transfer`,
      {
        method: 'POST',

        headers: {
          'Content-Type':
            'application/json',

          Authorization: `Bearer ${token}`,
        },

        body: JSON.stringify({
          recipientEmail: recipientId,

          amount: Number(value),

          pin,
        }),
      },
    );

    const data =
      await response.json();

    if (!response.ok) {
      throw new Error(
        data.message ||
          'Transfer failed',
      );
    }

    alert('Transfer reyisi 🔥');

    setRecipient('');
    setAmount('');
    setPin('');

    await fetchData();

  } catch (error: any) {
    alert(
      error.message ||
        'Erreur transfer',
    );
  } finally {
    setLoading(false);
  }
};

  const handleWithdraw = async () => {
    const token = localStorage.getItem('token');
    try {
      const res = await fetch(`${backendUrl}/wallet/withdraw`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
          amount: parseFloat(withdrawAmount),
          method: withdrawMethod,
          accountInfo: withdrawAccountInfo,
          ...(withdrawMethod === 'bank' ? {
            fullName: withdrawFullName,
            currency: withdrawBankCurrency,
            bankDetails: withdrawBankDetails,
          } : {}),
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        alert("Demann retrè voye !");
        fetchData();
      } else {
        showToast(data.message || 'Erè pandan demann retrè a.', 'error');
      }
    } catch (e) { alert("Erè koneksyon"); }
  };

  // 28/11/2026 — Sumsub : récupère le lien WebSDK. Appelé à l'affichage de
  // l'écran KYC (useEffect sur showKycForm) et par le bouton « Réessayer ».
  const fetchSumsubLink = useCallback(async () => {
    setSumsubLinkLoading(true);
    setSumsubLinkError(false);
    setSumsubUrl(null);
    try {
      const token = localStorage.getItem('token');
      const currentBackendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || backendUrl;
      const res = await fetch(`${currentBackendUrl}/kyc/sumsub/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: '{}',
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      if (!data?.url) throw new Error('no url');
      setSumsubUrl(data.url);
    } catch {
      setSumsubLinkError(true);
    } finally {
      setSumsubLinkLoading(false);
    }
  }, [backendUrl]);

  const openSumsub = () => { if (sumsubUrl) window.open(sumsubUrl, '_blank'); };

  // Demande le lien dès que l'écran KYC s'affiche (évite le blocage de popup).
  useEffect(() => { if (showKycForm) fetchSumsubLink(); }, [showKycForm, fetchSumsubLink]);

  // Au retour de l'onglet Sumsub : recharge le statut (en plus du polling et du
  // visibilitychange existants).
  useEffect(() => {
    const onFocus = () => fetchData();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  // 28/11/2026 — Panneau Sumsub (unique parcours KYC) : chargement, erreur
  // (+ Réessayer), état REJECTED (+ Reprendre la vérification), ouverture onglet.
  const renderSumsubKyc = () => {
    const rejected = user?.kyc?.status === 'REJECTED';
    if (sumsubLinkError) {
      return (
        <div className="p-5 bg-[var(--oz-surface)] border border-[var(--oz-border)] rounded-2xl text-center space-y-4">
          <p className="text-xs font-bold text-[var(--oz-text)]">La vérification d&apos;identité est momentanément indisponible. Réessaie dans quelques minutes.</p>
          <button onClick={fetchSumsubLink} className="w-full bg-[#FF6B00] text-white py-4 rounded-2xl font-black uppercase italic tracking-widest text-xs transition-all active:scale-95 hover:bg-[#e66000]">Réessayer</button>
        </div>
      );
    }
    return (
      <div className="space-y-4">
        {rejected && (
          <div className="p-4 bg-red-50 rounded-2xl border border-red-100">
            <p className="text-[10px] font-black uppercase text-red-700 tracking-widest">Verifikasyon refize</p>
            <p className="text-[9px] font-bold text-red-600 mt-1 leading-relaxed">Dokiman yo pa t aksepte. Ou ka reprann verifikasyon an.</p>
          </div>
        )}
        <button onClick={openSumsub} disabled={sumsubLinkLoading || !sumsubUrl}
          className="w-full bg-[#FF6B00] text-white py-5 rounded-2xl font-black uppercase italic tracking-widest shadow-lg text-xs transition-all active:scale-95 hover:bg-[#e66000] flex items-center justify-center gap-2 disabled:opacity-50">
          {sumsubLinkLoading
            ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            : (rejected ? 'Reprann Verifikasyon' : 'Kòmanse Verifikasyon')}
        </button>
        <p className="text-[8px] font-bold uppercase tracking-wider text-[var(--oz-text-sec)] text-center">Verifikasyon an ap louvri nan yon nouvo onglet.</p>
      </div>
    );
  };

  // 28/11/2026 — LEGACY, INACCESSIBLE : l'ancien formulaire maison (champs +
  // upload pièce/selfie + contrôle de solde + POST /kyc/submit) n'est plus
  // atteignable depuis l'UI (bloc {false && …} dans l'onglet profil). Conservé
  // volontairement — ne pas supprimer. Remplacé par renderSumsubKyc().
  // --- SUBMIT KYC WITH TWO PHOTOS (ID + PROFILE PHOTO) ---
  const handleKycSubmit = async () => {
    if (!kycData.firstName || !kycData.lastName || !kycData.idNumber || !kycData.line1 || !kycData.city) {
      showToast("Tanpri ranpli tout chan ki obligatwa yo", "error");
      return;
    }
    if (!idCardFile) {
      showToast("Tanpri upload foto pyès idantite w la", "error");
      return;
    }
    if (!userPhotoFile) {
      showToast("Tanpri mete yon foto pa w (Selfie) pou verifikasyon", "error");
      return;
    }
    const ACCEPTED_KYC_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!ACCEPTED_KYC_TYPES.includes(idCardFile.type)) {
      showToast('Foto pyès idantite a: sèlman JPEG, PNG, WEBP aksepte (pa PDF, pa HEIC).', 'error');
      return;
    }
    if (!ACCEPTED_KYC_TYPES.includes(userPhotoFile.type)) {
      showToast('Selfie a: sèlman JPEG, PNG, WEBP aksepte (pa PDF, pa HEIC).', 'error');
      return;
    }

    const kycCostHtg = pricing.kycFeeHtg;
    const currentBalance = user?.wallet?.balance || 0;

    if (kycCostHtg > 0 && currentBalance < kycCostHtg) {
      showToast(`Balans ou pa ase. Ou bezwen omwen ~${kycCostHtg.toLocaleString('fr-FR')} HTG pou peye frè KYC a.`, "error");
      return;
    }

    setKycLoading(true);
    const token = localStorage.getItem('token');
    const currentBackendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || backendUrl;

    try {
      const formDataToSend = new FormData();
      formDataToSend.append('idType', kycData.idType);
      formDataToSend.append('idNumber', kycData.idNumber);
      formDataToSend.append('idCardFile', idCardFile);
      formDataToSend.append('userPhotoFile', userPhotoFile);

      formDataToSend.append('additionalData', JSON.stringify({
        firstName: kycData.firstName,
        lastName: kycData.lastName,
        phoneNumber: kycData.phoneNumber,
        line1: kycData.line1,
        city: kycData.city,
        state: kycData.state,
        zipCode: kycData.zipCode,
        country: kycData.country,
        dateOfBirth: kycData.dateOfBirth,
      }));

      const res = await fetch(`${currentBackendUrl}/kyc/submit`, {
        method: 'POST',
        headers: { 
          'Authorization': `Bearer ${token}`
          // REMAK: Pa mete 'Content-Type': 'application/json' lè w ap voye FormData
        },
        body: formDataToSend
      });

      const data = await res.json();

      if (res.ok) {
        showToast(
          pricing.renaissancePricingEnabled
            ? "Verifikasyon soumèt ak siksè! Li 100% gratis. 🎉"
            : "Verifikasyon soumèt epi ~3,375 HTG debite ak siksè! 🎉",
          "success"
        );
        setShowKycForm(false);
        
        // 1. Kreye nouvo objè user a ak status PENDING lan
        const updatedUser = { 
          ...user, 
          kyc: { status: 'PENDING' },
        };
        
        // 2. Mete l nan State la pou l chanje sou ekran an kounye a
        setUser(updatedUser);
        
        // 3. SOVE L NAN LOCALSTORAGE pou lè w refresh li pa disparèt!
        localStorage.setItem('user', JSON.stringify(updatedUser));
        
        // 4. Reload done yo depi nan sèvè a pou sekirite
        fetchData();
      } else {
        showToast(data.message || "Erè pandan n ap soumèt KYC a.", "error");
      }
    } catch (err) {
      console.error("Détail erè KYC nan Console lan:", err);
      showToast("Erè rezo! Verifye si backend la ap kouri.", "error");
    } finally {
      setKycLoading(false);
    }
  };
 
  if (loading || !user || !minLoadDone) return (
    <div className="font-space-grotesk" style={{
      minHeight: '100vh', display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      position: 'relative', overflow: 'hidden',
      background: 'radial-gradient(130% 80% at 50% -8%, #1c1322 0%, #0a0c14 56%)',
    }}>

      {/* Ambient orb — orange top-center */}
      <div aria-hidden style={{
        position: 'absolute', top: -60, left: '50%', transform: 'translateX(-50%)',
        width: 480, height: 380, borderRadius: '50%',
        background: 'radial-gradient(circle, rgba(255,122,0,.18), transparent 68%)',
        filter: 'blur(40px)', pointerEvents: 'none',
        animation: 'floatA 12s ease-in-out infinite',
      }} />
      {/* Ambient orb — purple bottom-right */}
      <div aria-hidden style={{
        position: 'absolute', bottom: 0, right: -80,
        width: 340, height: 340, borderRadius: '50%',
        background: 'radial-gradient(circle, rgba(120,60,255,.14), transparent 70%)',
        filter: 'blur(36px)', pointerEvents: 'none',
        animation: 'floatB 15s ease-in-out infinite',
      }} />

      {/* Logo mark + pulse rings */}
      <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
        {/* Ring 1 */}
        <div aria-hidden style={{
          position: 'absolute', top: -20, right: -20, bottom: -20, left: -20,
          borderRadius: 'clamp(52px, 7.5vw, 62px)',
          border: '1.5px solid rgba(255,122,0,.5)',
          pointerEvents: 'none',
          animation: 'splashRing 2.4s ease-out infinite',
        }} />
        {/* Ring 2 */}
        <div aria-hidden style={{
          position: 'absolute', top: -20, right: -20, bottom: -20, left: -20,
          borderRadius: 'clamp(52px, 7.5vw, 62px)',
          border: '1.5px solid rgba(255,122,0,.5)',
          pointerEvents: 'none',
          animation: 'splashRing 2.4s ease-out 1.2s infinite',
        }} />

        {/* Logo box */}
        <div style={{
          width: 'clamp(108px, 22vw, 140px)', height: 'clamp(108px, 22vw, 140px)',
          borderRadius: 'clamp(32px, 5vw, 42px)',
          background: 'linear-gradient(140deg, #FF8a1a, #FF6B00)',
          boxShadow: '0 22px 50px -14px rgba(255,107,0,.7)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          position: 'relative', overflow: 'hidden',
          animation: 'splashBreath 2.6s ease-in-out infinite',
        }}>
          {/* Diagonal shine sweep */}
          <div aria-hidden style={{
            position: 'absolute', top: '-10%', left: 0,
            width: '38%', height: '120%', pointerEvents: 'none',
            background: 'linear-gradient(105deg, transparent, rgba(255,255,255,.28) 50%, transparent)',
            animation: 'splashShine 2.8s linear infinite',
          }} />
          {/* Card / wallet icon */}
          <svg width="54" height="40" viewBox="0 0 54 40" fill="none" aria-hidden>
            <rect x="2" y="2" width="50" height="36" rx="8" stroke="white" strokeWidth="2.5" />
            <line x1="2" y1="14" x2="52" y2="14" stroke="white" strokeWidth="2.5" />
            <rect x="8" y="21" width="14" height="8" rx="2.5" fill="white" fillOpacity="0.8" />
          </svg>
        </div>
      </div>

      {/* Wordmark */}
      <div style={{ marginTop: 32, textAlign: 'center', animation: 'fadeUp 0.6s 0.3s both' }}>
        <p style={{ margin: 0, fontSize: 'clamp(22px, 5.5vw, 28px)', fontWeight: 700, fontStyle: 'italic', textTransform: 'uppercase', letterSpacing: '0.08em', color: 'white', lineHeight: 1 }}>
          OZAMA<span style={{ color: '#FF7A00' }}>PAY</span>
        </p>
        <p style={{ margin: '8px 0 0', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.25em', color: 'rgba(255,255,255,.45)', fontWeight: 500 }}>
          Bankè dijital Ayiti a
        </p>
      </div>

      {/* Progress bar */}
      <div style={{
        marginTop: 28, animation: 'fadeUp 0.6s 0.5s both',
        width: 'clamp(230px, 55vw, 320px)', height: 6,
        borderRadius: 99, background: 'rgba(255,255,255,.09)', overflow: 'hidden',
      }}>
        <div style={{
          width: '6%', height: '100%', borderRadius: 99,
          background: 'linear-gradient(90deg, #FF7A00, #ff9d4d)',
          boxShadow: '0 0 12px 2px rgba(255,122,0,.5)',
          animation: 'splashBar 2.7s cubic-bezier(.4,0,.2,1) infinite',
        }} />
      </div>

      {/* Bounce dots + label */}
      <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, animation: 'fadeUp 0.6s 0.65s both' }}>
        <div style={{ display: 'flex', gap: 7 }}>
          {[0, 1, 2].map(i => (
            <div key={i} style={{ width: 6, height: 6, borderRadius: '50%', background: '#FF7A00', animation: `splashDot 1.4s ease-in-out ${i * 0.2}s infinite` }} />
          ))}
        </div>
        <span style={{ fontSize: 10, letterSpacing: '0.18em', textTransform: 'uppercase', color: 'rgba(255,255,255,.38)', fontWeight: 600 }}>
          N ap prepare kont ou…
        </span>
      </div>

      {/* Footer — security badge */}
      <div style={{ position: 'absolute', bottom: 'max(28px, env(safe-area-inset-bottom))', left: 0, right: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, animation: 'fadeUp 0.6s 0.8s both' }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#22C55E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
          <polyline points="9 12 11 14 15 10" />
        </svg>
        <span style={{ fontSize: 9.5, letterSpacing: '0.2em', textTransform: 'uppercase', color: 'rgba(255,255,255,.30)', fontWeight: 600 }}>
          Sekirize · chifre bout-a-bout
        </span>
      </div>
    </div>
  );
 
  const displayName = user?.name || user?.email?.split('@')[0] || 'Itilizatè';
 
  return (
    <main className="min-h-screen font-space-grotesk overflow-x-hidden relative pb-32 lg:pb-0 lg:pl-64" style={{ background: glass.pageGradient }}>
      {/* TOAST NOTIFICATION */}
      {toast && (
        <div
          style={{
            backdropFilter: 'blur(20px)',
            background: 'rgba(15,18,30,0.95)',
            opacity: toastFading ? 0 : 1,
            transform: toastFading ? 'translateY(-6px)' : 'translateY(0)',
            transition: 'opacity 0.35s ease, transform 0.35s ease',
            top: 'calc(1.5rem + env(safe-area-inset-top))',
          }}
          className="fixed left-4 right-4 z-[999] border border-white/10 text-white px-4 py-4 rounded-2xl shadow-xl"
        >
          <div className="flex items-center gap-3">
            <Zap size={15} className={`flex-shrink-0 ${toast.type === 'success' ? 'text-green-400' : toast.type === 'warning' ? 'text-yellow-400' : 'text-[#FF7A00]'}`} />
            <span className="flex-1 font-black italic uppercase text-[10px] tracking-widest leading-relaxed">{toast.message}</span>
            <button onClick={closeToast} className="flex-shrink-0 p-1.5 rounded-full hover:bg-white/10 active:scale-90 transition-all">
              <X size={13} className="text-white/50" />
            </button>
          </div>
        </div>
      )}
 
      {/* ── ONBOARDING MODAL ── */}
      {showOnboarding && (() => {
        const steps = [
          {
            emoji: '🇭🇹',
            title: 'Byenvini nan OZAMAPAY!',
            text: 'Premye platfòm peman dijital ayisyen. Kòmanse an 4 etap senp.',
            btn: 'Kòmanse →',
          },
          {
            icon: <PlusCircle size={48} className="text-[#FF6B00]" />,
            title: 'Etap 1: Chaje Bous Ou',
            text: 'Klike TOPUP pou ajoute lajan nan kont ou via MonCash, Zelle ak plis.',
            btn: 'Kontinye →',
          },
          {
            icon: <Shield size={48} className="text-[#FF6B00]" />,
            title: 'Etap 2: Verifye Idantite Ou',
            text: pricing.renaissancePricingEnabled
              ? 'Pase KYC pou jwenn aksè konplè. Sa pran < 24h. Li 100% gratis.'
              : 'Pase KYC pou jwenn aksè konplè. Sa pran < 24h. Frè: ~3,375 HTG.',
            btn: 'Kontinye →',
          },
          {
            icon: <CreditCard size={48} className="text-[#FF6B00]" />,
            title: 'Etap 3: Kreye Kat VISA Ou',
            text: pricing.renaissancePricingEnabled
              ? `Apre KYC, kreye kat VISA ou pou ${pricing.cardCreationFeeHtg} HTG. Achte sou Amazon, Netflix ak plis!`
              : 'Apre KYC, kreye kat VISA GRATIS. Achte sou Amazon, Netflix ak plis!',
            btn: 'Kòmanse Kounye a! 🚀',
          },
        ];
        const step = steps[onboardingStep];
        const isLast = onboardingStep === steps.length - 1;
        const finish = () => {
          localStorage.setItem('ozama_onboarded', 'true');
          setShowOnboarding(false);
          setOnboardingStep(0);
        };
        return (
          <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center p-4" style={{ background: 'rgba(0,0,0,0.88)' }}>
            <div className="w-full max-w-sm bg-[var(--oz-surface)] rounded-3xl overflow-hidden shadow-2xl animate-in zoom-in duration-300">
              {/* Skip */}
              <div className="flex justify-end px-5 pt-4">
                <button onClick={finish} className="text-[10px] font-black text-[var(--oz-text-sec)] uppercase tracking-widest hover:text-[var(--oz-text-sec)] transition">
                  Pase
                </button>
              </div>

              {/* Content */}
              <div className="px-7 pt-2 pb-6 text-center">
                <div className="flex items-center justify-center mb-5 h-20">
                  {'emoji' in step ? (
                    <span className="text-6xl">{(step as any).emoji}</span>
                  ) : (
                    <div className="w-20 h-20 bg-orange-50 rounded-3xl flex items-center justify-center">
                      {(step as any).icon}
                    </div>
                  )}
                </div>
                <h2 className="text-xl font-black text-[var(--oz-text)] leading-tight mb-3">{step.title}</h2>
                <p className="text-sm text-[var(--oz-text-sec)] leading-relaxed mb-8">{step.text}</p>

                {/* Progress dots */}
                <div className="flex justify-center gap-2 mb-6">
                  {steps.map((_, i) => (
                    <div
                      key={i}
                      className={`h-2 rounded-full transition-all duration-300 ${i === onboardingStep ? 'w-6 bg-[#FF6B00]' : 'w-2 bg-[var(--oz-border)]'}`}
                    />
                  ))}
                </div>

                <button
                  onClick={() => {
                    if (isLast) finish();
                    else setOnboardingStep(s => s + 1);
                  }}
                  className="w-full py-4 rounded-2xl bg-[#FF6B00] text-white font-black text-sm uppercase tracking-widest hover:bg-[#e85f00] transition active:scale-[0.98]"
                >
                  {step.btn}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── KÒD OTP KAT MODAL ── */}
      {cardOtp && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-6" style={{ background: 'rgba(0,0,0,0.85)' }}>
          <div className="relative w-full max-w-[340px] rounded-3xl p-6 border shadow-2xl flex flex-col items-center" style={{ background: colors.surface, borderColor: colors.border }}>
            <ShieldCheck size={32} className="text-[#FF7A00] mb-2" />
            <h3 className="font-black italic text-[15px] uppercase tracking-[1px] mb-1 text-center" style={{ color: colors.textPrimary }}>Kòd Otorizasyon</h3>
            <p className="font-medium text-[11px] text-center mb-4" style={{ color: colors.textSecondary }}>
              Yon machann mande yon kòd pou konplete acha ou a{cardOtp.last4 ? ` sou kat ...${cardOtp.last4}` : ''}
            </p>
            <div className="w-full rounded-2xl border-2 py-6 mb-3 text-center" style={{ borderColor: '#FF7A00', background: 'rgba(255,122,0,0.08)' }}>
              <p className="font-black" style={{ fontSize: 40, letterSpacing: 10, color: '#FF7A00', fontFamily: 'monospace' }}>{cardOtp.code}</p>
            </div>
            <p className="font-medium text-[11px] mb-5" style={{ color: colors.textSecondary }}>
              Ekspire nan {Math.floor(cardOtp.expiresInSeconds / 60)}:{String(cardOtp.expiresInSeconds % 60).padStart(2, '0')}
            </p>
            <div className="flex gap-2 w-full">
              <button
                onClick={() => { navigator.clipboard.writeText(cardOtp.code); }}
                className="flex-1 font-black italic uppercase text-[12px] rounded-2xl active:scale-95 transition-all py-3.5"
                style={{ background: colors.background, border: `1px solid ${colors.border}`, color: colors.textPrimary, letterSpacing: '1px' }}
              >
                Kopye
              </button>
              <button
                onClick={() => setCardOtp(null)}
                className="flex-1 font-black italic uppercase text-[12px] text-white rounded-2xl active:scale-95 transition-all py-3.5"
                style={{ background: colors.accent, letterSpacing: '1px' }}
              >
                Fèmen
              </button>
            </div>
          </div>
        </div>
      )}


      <div className="px-4 lg:px-8 lg:max-w-[1400px] lg:mx-auto lg:w-full">

        {/* --- HOME SECTION --- */}
        {activeTab === 'home' && (
          <>
          {/* ── Mobile layout (hidden on desktop) ── */}
          <div className="lg:hidden animate-in fade-in duration-500" style={{ paddingTop: 'calc(292px + env(safe-area-inset-top))' }}>
            {/* FIXED HERO: header + balance card + action buttons */}
            <div style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 40, background: glass.headerBg, backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)', paddingTop: 'env(safe-area-inset-top)' }}>
              <header className="px-4 pt-2 pb-2 flex justify-between items-center">
                <div className="flex items-center gap-3">
                  {/* gradient-ring avatar */}
                  <div style={{ position: 'relative', width: 46, height: 46, borderRadius: '50%', padding: 2, background: 'linear-gradient(135deg,#FF7A00,#ff9d4d)', flexShrink: 0 }}>
                    <div style={{ width: '100%', height: '100%', borderRadius: '50%', background: glass.innerDark, display: 'flex', alignItems: 'center', justifyContent: 'center', color: colors.textPrimary, fontWeight: 700, fontSize: 15 }}>
                      {displayName.substring(0, 2).toUpperCase()}
                    </div>
                    <span className="oz-dotPulse" style={{ position: 'absolute', bottom: 0, right: 0, width: 11, height: 11, borderRadius: '50%', background: '#22C55E', border: `2px solid ${glass.innerDark}` }} />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <h1 className="text-[16px] font-black tracking-tighter uppercase italic truncate max-w-[160px] leading-tight">{displayName}</h1>
                      <ShieldCheck size={14} className="text-[#FF7A00]" />
                    </div>
                    <p style={{ fontSize: 10, color: glass.textDimmer, fontWeight: 600, letterSpacing: '.04em' }}>Bonjou · <span className="text-[#FF7A00]">OzamaPay</span></p>
                  </div>
                </div>
                <div className="relative">
                  <button
                    onClick={() => setShowNotifications(v => !v)}
                    className="active:scale-90 transition-all relative"
                    style={{ width: 42, height: 42, borderRadius: 14, background: glass.bg, border: `1px solid ${glass.border}`, backdropFilter: 'blur(20px)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Bell size={19} color="#fff" />
                    {unreadCount > 0 && (
                      <span className="absolute min-w-[18px] h-[18px] bg-[#FF7A00] rounded-full flex items-center justify-center text-white text-[9px] font-black px-1" style={{ top: -4, right: -4 }}>
                        {unreadCount > 9 ? '9+' : unreadCount}
                      </span>
                    )}
                  </button>

                  {/* Notification panel */}
                  {showNotifications && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setShowNotifications(false)} />
                      <div className="absolute right-0 top-14 z-50 w-80 bg-[var(--oz-surface)] rounded-3xl shadow-2xl border border-[var(--oz-border)] overflow-hidden">
                        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--oz-border)]">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-black text-[var(--oz-text)] uppercase tracking-wider">Notifikasyon</span>
                            {unreadCount > 0 && (
                              <span className="text-[9px] font-black bg-[#FF6B00] text-white px-2 py-0.5 rounded-full">{unreadCount}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            {unreadCount > 0 && (
                              <button onClick={handleMarkAllRead} className="text-[9px] font-black text-[#FF6B00] uppercase tracking-wider hover:underline">
                                Li tout
                              </button>
                            )}
                            <button onClick={() => setShowNotifications(false)} className="w-7 h-7 rounded-2xl bg-[var(--oz-surface)] flex items-center justify-center text-[var(--oz-text-sec)] hover:bg-[var(--oz-surface)] transition">
                              <X size={13} />
                            </button>
                          </div>
                        </div>
                        <div className="max-h-96 overflow-y-auto">
                          {notifications.length === 0 ? (
                            <div className="py-12 flex flex-col items-center gap-3">
                              <Bell size={28} className="text-gray-200" />
                              <p className="text-xs text-[var(--oz-text-sec)] font-bold">Pa gen notifikasyon toujou</p>
                            </div>
                          ) : (
                            notifications.map((n: any) => (
                              <div key={n.id} className={`flex items-start gap-3 px-5 py-4 border-b border-[var(--oz-border)] last:border-0 ${n.isRead ? 'bg-[var(--oz-surface)]' : 'bg-[var(--oz-bg)]'}`}>
                                <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${n.type === 'SUCCESS' ? 'bg-emerald-100' : n.type === 'ERROR' ? 'bg-red-100' : n.type === 'WARNING' ? 'bg-yellow-100' : 'bg-[#FF6B00]/10'}`}>
                                  <span className={`text-[10px] font-black ${n.type === 'SUCCESS' ? 'text-emerald-600' : n.type === 'ERROR' ? 'text-red-500' : n.type === 'WARNING' ? 'text-yellow-600' : 'text-[#FF6B00]'}`}>
                                    {n.type === 'SUCCESS' ? '✓' : n.type === 'ERROR' ? '✕' : n.type === 'WARNING' ? '!' : 'i'}
                                  </span>
                                </div>
                                <div className="flex-1 min-w-0">
                                  <p className="text-xs font-black text-[var(--oz-text)] leading-snug">{n.title}</p>
                                  <p className="text-[11px] text-[var(--oz-text-sec)] mt-0.5 leading-relaxed">{n.message}</p>
                                  <p className="text-[10px] text-[var(--oz-text-sec)] mt-1 font-bold">{timeAgo(n.createdAt)}</p>
                                </div>
                                {!n.isRead && <div className="w-2 h-2 bg-[#FF6B00] rounded-full shrink-0 mt-1.5" />}
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </header>
              <div className="px-4 pb-4">
              {/* BALANCE CARD — glass + glow + sparkline */}
              <div className="relative w-full overflow-hidden oz-glass-strong" style={{ borderRadius: 30, padding: 18 }}>
                {/* orange glow blob */}
                <div aria-hidden style={{ position: 'absolute', top: -30, right: -10, width: 160, height: 160, borderRadius: '50%', background: 'radial-gradient(circle,rgba(255,122,0,.22),transparent 70%)', pointerEvents: 'none' }} />
                {/* label row */}
                <div className="flex justify-between items-center">
                  <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 10, color: glass.textDim }}>BALANS DISPONIB</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'rgba(34,197,94,.14)', padding: '4px 9px', borderRadius: 20 }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none"><path d="M5 19L19 5M19 5h-9M19 5v9" stroke="#22C55E" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    <span style={{ fontSize: 10, fontWeight: 700, color: '#22C55E' }}>Aktif</span>
                  </span>
                </div>
                {/* balance number */}
                {(() => {
                  const raw = Number(user.wallet?.balance || 0);
                  const formatted = raw.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                  const dotIdx = formatted.lastIndexOf('.');
                  const whole = formatted.slice(0, dotIdx);
                  const dec = formatted.slice(dotIdx);
                  return (
                    <p className="oz-balIn" style={{ fontWeight: 700, fontSize: 38, color: colors.textPrimary, letterSpacing: '-0.02em', marginTop: 8 }}>
                      {whole}<span style={{ fontSize: 19, color: glass.textDim }}>{dec} <span style={{ fontSize: 13, letterSpacing: 0 }}>HTG</span></span>
                    </p>
                  );
                })()}
              </div>

              {/* QUICK ACTIONS */}
              <div className="flex flex-row gap-2 mt-4">
                {[
                  { id: 'VOYE',  icon: <Send size={19} />,       action: () => setShowSendModal(true), primary: true },
                  { id: 'TOPUP', icon: <PlusCircle size={19} />, action: () => setActiveTab('topup') },
                  { id: 'RETRÈ', icon: <Banknote size={19} />,   action: () => setActiveTab('withdraw') },
                  { id: 'KAT',   icon: <CreditCard size={19} />, action: () => setActiveTab('cards') },
                ].map((item) => (
                  <button key={item.id} onClick={item.action} className="flex-1 flex flex-col items-center gap-[7px] active:scale-95 transition-all">
                    <div className={(item as any).primary ? 'oz-glowPulse' : ''} style={(item as any).primary
                      ? { width: 52, height: 52, borderRadius: 18, background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#FFFFFF' }
                      : { width: 52, height: 52, borderRadius: 18, background: glass.bg, border: `1px solid ${glass.border}`, backdropFilter: 'blur(20px)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: colors.textPrimary }
                    }>
                      {item.icon}
                    </div>
                    <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase' as const, color: glass.textDim }}>{item.id}</span>
                  </button>
                ))}
                <button onClick={() => setShowQrModal(true)} className="flex-1 flex flex-col items-center gap-[7px] active:scale-95 transition-all">
                  <div style={{ width: 52, height: 52, borderRadius: 18, background: glass.bg, border: `1px solid ${glass.border}`, backdropFilter: 'blur(20px)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: colors.textPrimary }}>
                    <QrCode size={19} />
                  </div>
                  <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase' as const, color: glass.textDim }}>QR</span>
                </button>
              </div>

              {/* QR MODAL */}
              {showQrModal && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center p-6" style={{ background: 'rgba(0,0,0,0.78)' }} onClick={() => setShowQrModal(false)}>
                  <div className="relative w-full max-w-[320px] rounded-3xl p-6 border shadow-2xl flex flex-col items-center" style={{ background: colors.surface, borderColor: colors.border }} onClick={e => e.stopPropagation()}>
                    <h3 className="font-black italic text-[16px] uppercase tracking-[1px] mb-1 text-center" style={{ color: colors.textPrimary }}>Kòd QR Peman Ou</h3>
                    <p className="font-medium text-[11px] text-center mb-2" style={{ color: colors.textSecondary }}>Lòt moun skane sa pou voye kòb ba ou</p>
                    <div className="flex flex-col items-center gap-2 mb-4">
                      <p className="font-medium text-[11px] text-center" style={{ color: colors.textSecondary }}>Kijan pou resevwa lajan?</p>
                      <VideoGuideBadge phrase="Kijan pou resevwa lajan?" />
                    </div>
                    <div className="p-4 rounded-2xl border mb-4" style={{ background: colors.background, borderColor: colors.border }}>
                      <QRCodeSVG
                        id="qr-svg"
                        value={`https://ozamapay.com/pay?to=${user?.email || ''}`}
                        size={180}
                        fgColor={colors.accent}
                        bgColor={colors.background}
                        level="M"
                      />
                    </div>
                    <p className="font-black italic text-[14px] uppercase tracking-[1px] mb-1" style={{ color: colors.textPrimary }}>{displayName}</p>
                    {user?.email && <p className="font-medium text-[12px] mb-6" style={{ color: colors.textSecondary }}>{user.email}</p>}
                    <button
                      onClick={() => setShowQrModal(false)}
                      className="font-black italic uppercase text-[12px] text-white rounded-2xl active:scale-95 transition-all"
                      style={{ background: colors.accent, paddingTop: 14, paddingBottom: 14, paddingLeft: 32, paddingRight: 32, letterSpacing: '2px' }}
                    >
                      FÈMEN
                    </button>
                  </div>
                </div>
              )}
              </div>
              {/* RECENT ACTIVITY header — pinned in fixed hero, never scrolls */}
              <div className="flex justify-between items-center px-4 pt-2 pb-2">
                <div className="flex items-center gap-[6px]">
                  <Activity size={14} className="text-[#FF7A00]" />
                  <h3 className="font-black italic uppercase text-[13px] tracking-[1px]" style={{ color: colors.textPrimary }}>DÈNYE TRANZAKSYON</h3>
                </div>
                <button onClick={() => { if (typeof window !== 'undefined') window.location.href = '/dashboard/transactions'; }} className="text-[#FF7A00] text-[11px] font-black italic tracking-[0.5px]">Wè Tout →</button>
              </div>
            </div>

            <div className="pb-24 pt-2">

            <div className="space-y-2">
              {displayFeed.length === 0 ? (
                <p className="font-medium italic text-[13px] text-center py-6 rounded-[28px] border border-[var(--oz-border)]" style={{ background: colors.surface, color: colors.textSecondary }}>
                  Pa gen okenn tranzaksyon poko.
                </p>
              ) : (
                displayFeed.slice(0, 3).map((t: any, idx) => {
                  const isDebit = t.source === 'CARD'
                    ? t.type === 'AUTHORIZATION'
                    : t.type === 'WITHDRAWAL' || t.type === 'DEBIT' || t.type === 'sent' ||
                      t.type === 'PAYMENT' || t.type === 'CARD' ||
                      (t.type === 'TRANSFER' && t.senderWallet?.user?.email === user?.email);

                  const TX_LABELS: Record<string, string> = {
                    TRANSFER: 'Virement', PAYMENT: 'Peman', TOPUP: 'Rechajman',
                    WITHDRAWAL: 'Retrè', CARD: 'Kat',
                  };
                  const txTitle = txDisplayTitle(t) ?? (TX_LABELS[t.type] || t.type || 'Tranzaksyon');
                  const merchantSrc = txMerchantSource(t);
                  const showMerchantAvatar = !!(merchantSrc.merchant || merchantSrc.narrative);
                  const amtNum = Number(t.amount || 0);
                  const amtDisplay = t.source === 'CARD'
                    ? `$${amtNum.toFixed(2)}`
                    : amtNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                  const statusUpper = (t.status || '').toUpperCase();
                  const statusColor = statusUpper === 'COMPLETED' || statusUpper === 'COMPLETE' ? colors.success
                    : (statusUpper === 'PENDING' || statusUpper === 'PROCESSING') ? colors.accent
                    : colors.error;
                  const STATUS_TX: Record<string, string> = {
                    COMPLETED: 'Konplete', COMPLETE: 'Konplete', PENDING: 'Annatant', PROCESSING: 'Ap trete',
                    FAILED: 'Echwe', REJECTED: 'Refize', CANCELLED: 'Anile',
                  };

                  return (
                    <div key={t.id || idx} className="tx-item flex items-center justify-between p-4 gap-2 transition-all active:scale-[0.98]" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}`, backdropFilter: 'blur(20px)', borderRadius: 20 }}>
                      <div className="flex items-center gap-2 min-w-0">
                        {showMerchantAvatar ? (
                          <MerchantAvatar merchant={merchantSrc.merchant} narrative={merchantSrc.narrative} isDark={isDark} size={40} />
                        ) : (
                          <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0"
                               style={{ background: isDebit ? 'rgba(239,68,68,.14)' : 'rgba(34,197,94,.14)' }}>
                            {isDebit
                              ? <ArrowUpCircle size={18} color="#EF4444" />
                              : <ArrowDownCircle size={18} color="#22C55E" />}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="font-black italic uppercase text-[11px] tracking-[0.5px] mb-[2px] truncate" style={{ color: colors.textPrimary }}>
                            {txTitle}
                          </p>
                          <p className="font-medium text-[10px]" style={{ color: glass.textDimmer }}>
                            {t.createdAt ? formatTxDate(t.createdAt) : 'Kounye a'}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 flex-shrink-0">
                        <span className="font-black text-[13px]" style={{ color: isDebit ? '#EF4444' : '#22C55E' }}>
                          {isDebit ? '-' : '+'}{amtDisplay}
                        </span>
                        <span className="font-black uppercase text-[8px] px-[6px] py-[2px] rounded-full"
                              style={{ background: `${statusColor}22`, color: statusColor }}>
                          {STATUS_TX[statusUpper] || t.status}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="mt-4 mb-2">
              <h3 className="font-black italic uppercase text-[13px] tracking-[1px] mb-3 px-4"
                  style={{ color: colors.textPrimary }}>PWOMOSYON</h3>
              <div className="scrollbar-hide" style={{
                overflowX: 'auto',
                paddingLeft: 16, paddingRight: 16,
                WebkitMaskImage: 'linear-gradient(to right, transparent 0, black 24px, black calc(100% - 24px), transparent 100%)',
                maskImage: 'linear-gradient(to right, transparent 0, black 24px, black calc(100% - 24px), transparent 100%)',
              }}>
                <div
                  className="promo-track"
                  style={{ display: 'flex', gap: 12, width: 'max-content' }}
                >
                  {loopedPromos.map((promo, i) => (
                    <div key={i} style={{
                      width: 320, height: 140, borderRadius: 20, flexShrink: 0,
                      overflow: 'hidden', position: 'relative',
                    }}>
                      <img src={promo.src} alt={promo.alt}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    </div>
                  ))}
                </div>
              </div>
            </div>
            </div>
          </div>

          {/* ── Desktop home layout (2-col, hidden on mobile) ── */}
          <div className="hidden lg:grid lg:grid-cols-2 lg:gap-10 lg:py-10 lg:items-start animate-in fade-in duration-500">

            {/* LEFT COLUMN — balance + actions + activity */}
            <div className="flex flex-col gap-5">

              {/* Balance card — glass + glow + sparkline (desktop) */}
              <div className="relative overflow-hidden oz-glass-strong" style={{ borderRadius: 30, padding: 26, maxWidth: 420 }}>
                <div aria-hidden style={{ position: 'absolute', top: -30, right: -10, width: 180, height: 180, borderRadius: '50%', background: 'radial-gradient(circle,rgba(255,122,0,.22),transparent 70%)', pointerEvents: 'none' }} />
                <div className="flex justify-between items-center">
                  <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 10, color: glass.textDim }}>BALANS DISPONIB</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'rgba(34,197,94,.14)', padding: '4px 10px', borderRadius: 20 }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none"><path d="M5 19L19 5M19 5h-9M19 5v9" stroke="#22C55E" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    <span style={{ fontSize: 10, fontWeight: 700, color: '#22C55E' }}>Aktif</span>
                  </span>
                </div>
                {(() => {
                  const raw = Number(user.wallet?.balance || 0);
                  const formatted = raw.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                  const dotIdx = formatted.lastIndexOf('.');
                  const whole = formatted.slice(0, dotIdx);
                  const dec = formatted.slice(dotIdx);
                  return (
                    <p className="oz-balIn" style={{ fontWeight: 700, fontSize: 42, color: colors.textPrimary, letterSpacing: '-0.02em', marginTop: 10 }}>
                      {whole}<span style={{ fontSize: 21, color: glass.textDim }}>{dec} <span style={{ fontSize: 14, letterSpacing: 0 }}>HTG</span></span>
                    </p>
                  );
                })()}
                <svg width="100%" height="64" viewBox="0 0 320 64" preserveAspectRatio="none" style={{ display: 'block', marginTop: 12 }}>
                  <defs>
                    <linearGradient id="spk-d" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0" stopColor="#FF7A00" stopOpacity=".38" />
                      <stop offset="1" stopColor="#FF7A00" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path d="M0 46 C30 42 48 26 76 30 S122 12 150 22 S206 44 236 20 S294 8 320 16 L320 64 L0 64 Z" fill="url(#spk-d)" />
                  <path d="M0 46 C30 42 48 26 76 30 S122 12 150 22 S206 44 236 20 S294 8 320 16" fill="none" stroke="#FF7A00" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="600" strokeDashoffset="600" style={{ animation: 'dash 1.4s ease-out .2s forwards' }} />
                </svg>
                <div className="flex gap-[10px] mt-[4px]">
                  <div style={{ flex: 1, background: glass.bg, border: `1px solid ${glass.borderSubtle}`, borderRadius: 14, padding: '6px 12px' }}>
                    <div className="flex items-center gap-[6px]">
                      <div style={{ width: 18, height: 18, borderRadius: 5, background: 'rgba(34,197,94,.16)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <ArrowDownCircle size={10} color="#22C55E" />
                      </div>
                      <span style={{ fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '.14em', fontSize: 9, color: glass.textDim }}>ANTRE</span>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 13, color: colors.textPrimary, marginTop: 2 }}>
                      +{transactions.filter((t: any) => t.type === 'TOPUP' || (t.type === 'TRANSFER' && t.receiverWallet?.user?.email === user?.email)).reduce((s: number, t: any) => s + Number(t.amount || 0), 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}
                    </div>
                  </div>
                  <div style={{ flex: 1, background: glass.bg, border: `1px solid ${glass.borderSubtle}`, borderRadius: 14, padding: '6px 12px' }}>
                    <div className="flex items-center gap-[6px]">
                      <div style={{ width: 18, height: 18, borderRadius: 5, background: 'rgba(239,68,68,.16)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <ArrowUpCircle size={10} color="#EF4444" />
                      </div>
                      <span style={{ fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '.14em', fontSize: 9, color: glass.textDim }}>SOTI</span>
                    </div>
                    <div style={{ fontWeight: 600, fontSize: 13, color: colors.textPrimary, marginTop: 2 }}>
                      -{transactions.filter((t: any) => t.type === 'WITHDRAWAL' || (t.type === 'TRANSFER' && t.senderWallet?.user?.email === user?.email)).reduce((s: number, t: any) => s + Number(t.amount || 0), 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Quick actions (desktop) */}
              <div className="flex flex-row gap-3">
                {[
                  { id: 'VOYE',  icon: <Send size={20} />,       action: () => setShowSendModal(true), primary: true },
                  { id: 'TOPUP', icon: <PlusCircle size={20} />, action: () => setActiveTab('topup') },
                  { id: 'RETRÈ', icon: <Banknote size={20} />,   action: () => setActiveTab('withdraw') },
                  { id: 'KAT',   icon: <CreditCard size={20} />, action: () => setActiveTab('cards') },
                ].map((item) => (
                  <button key={item.id} onClick={item.action} className="flex flex-col items-center gap-[7px] hover:scale-105 transition-all">
                    <div className={(item as any).primary ? 'oz-glowPulse' : ''} style={(item as any).primary
                      ? { width: 56, height: 56, borderRadius: 19, background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#FFFFFF' }
                      : { width: 56, height: 56, borderRadius: 19, background: glass.bg, border: `1px solid ${glass.border}`, backdropFilter: 'blur(20px)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: colors.textPrimary }
                    }>
                      {item.icon}
                    </div>
                    <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase' as const, color: glass.textDim }}>{item.id}</span>
                  </button>
                ))}
                <button onClick={() => setShowQrModal(true)} className="flex flex-col items-center gap-[7px] hover:scale-105 transition-all">
                  <div style={{ width: 56, height: 56, borderRadius: 19, background: glass.bg, border: `1px solid ${glass.border}`, backdropFilter: 'blur(20px)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: colors.textPrimary }}>
                    <QrCode size={20} />
                  </div>
                  <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase' as const, color: glass.textDim }}>QR</span>
                </button>
              </div>

              {/* Recent activity */}
              <div>
                <div className="flex justify-between items-center mb-2">
                  <div className="flex items-center gap-[6px]">
                    <Activity size={14} className="text-[#FF7A00]" />
                    <h3 className="font-black italic uppercase text-[13px] tracking-[1px]" style={{ color: colors.textPrimary }}>DÈNYE TRANZAKSYON</h3>
                  </div>
                  <button
                    onClick={() => { if (typeof window !== 'undefined') window.location.href = '/dashboard/transactions'; }}
                    className="text-[11px] font-black italic tracking-[0.5px] hover:underline"
                    style={{ color: colors.accent }}
                  >
                    Wè Tout →
                  </button>
                </div>
                <div className="space-y-2">
                  {displayFeed.length === 0 ? (
                    <p className="font-medium italic text-[13px] text-center py-6 rounded-[28px] border border-[var(--oz-border)]" style={{ background: colors.surface, color: colors.textSecondary }}>
                      Pa gen okenn tranzaksyon poko.
                    </p>
                  ) : (
                    displayFeed.slice(0, 5).map((t: any, idx: number) => {
                      const isDebit = t.source === 'CARD'
                        ? t.type === 'AUTHORIZATION'
                        : t.type === 'WITHDRAWAL' || t.type === 'DEBIT' || t.type === 'sent' ||
                          t.type === 'PAYMENT' || t.type === 'CARD' ||
                          (t.type === 'TRANSFER' && t.senderWallet?.user?.email === user?.email);
                      const TX_LABELS_D: Record<string, string> = {
                        TRANSFER: 'Virement', PAYMENT: 'Peman', TOPUP: 'Rechajman', WITHDRAWAL: 'Retrè', CARD: 'Kat',
                      };
                      const txTitleD = txDisplayTitle(t) ?? (TX_LABELS_D[t.type] || t.type || 'Tranzaksyon');
                      const merchantSrcD = txMerchantSource(t);
                      const showMerchantAvatarD = !!(merchantSrcD.merchant || merchantSrcD.narrative);
                      const amtNum = Number(t.amount || 0);
                      const amtDisplay = t.source === 'CARD'
                        ? `$${amtNum.toFixed(2)}`
                        : amtNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                      const statusUpperD = (t.status || '').toUpperCase();
                      const statusColor = statusUpperD === 'COMPLETED' || statusUpperD === 'COMPLETE' ? colors.success
                        : (statusUpperD === 'PENDING' || statusUpperD === 'PROCESSING') ? colors.accent : colors.error;
                      const STATUS_TX_D: Record<string, string> = {
                        COMPLETED: 'Konplete', COMPLETE: 'Konplete', PENDING: 'Annatant', PROCESSING: 'Ap trete',
                        FAILED: 'Echwe', REJECTED: 'Refize', CANCELLED: 'Anile',
                      };
                      return (
                        <div key={t.id || idx} className="flex items-center justify-between p-4 gap-2 transition-all" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}`, backdropFilter: 'blur(20px)', borderRadius: 20 }}>
                          <div className="flex items-center gap-3 min-w-0">
                            {showMerchantAvatarD ? (
                              <MerchantAvatar merchant={merchantSrcD.merchant} narrative={merchantSrcD.narrative} isDark={isDark} size={40} />
                            ) : (
                              <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0"
                                   style={{ background: isDebit ? 'rgba(239,68,68,.14)' : 'rgba(34,197,94,.14)' }}>
                                {isDebit
                                  ? <ArrowUpCircle size={18} color="#EF4444" />
                                  : <ArrowDownCircle size={18} color="#22C55E" />}
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="font-black italic uppercase text-[11px] tracking-[0.5px] mb-[2px] truncate" style={{ color: colors.textPrimary }}>{txTitleD}</p>
                              <p className="font-medium text-[10px]" style={{ color: glass.textDimmer }}>{t.createdAt ? formatTxDate(t.createdAt) : 'Kounye a'}</p>
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1 flex-shrink-0">
                            <span className="font-black text-[13px]" style={{ color: isDebit ? '#EF4444' : '#22C55E' }}>
                              {isDebit ? '-' : '+'}{amtDisplay}
                            </span>
                            <span className="font-black uppercase text-[8px] px-[6px] py-[2px] rounded-full"
                                  style={{ background: `${statusColor}22`, color: statusColor }}>
                              {STATUS_TX_D[statusUpperD] || t.status}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* RIGHT COLUMN — upsell / feature cards */}
            <div className="flex flex-col gap-6">
              <div>
                <h2 className="text-xl font-black text-[var(--oz-text)] uppercase italic tracking-tight mb-1">
                  Alè pi lwen ak lajan ou
                </h2>
                <p className="text-xs text-[var(--oz-text-sec)] font-medium">Dekouvri tout sèvis OZAMAPAY ofri ou</p>
              </div>

              {/* Virtual Card */}
              <button
                onClick={() => setActiveTab('cards')}
                className="group relative overflow-hidden p-6 text-left transition-all oz-glass"
                style={{ borderRadius: 28, boxShadow: '0 12px 36px -16px rgba(0,0,0,.6)' }}
              >
                <div className="flex items-start justify-between mb-4">
                  <div style={{ width: 44, height: 44, borderRadius: 14, background: 'rgba(255,122,0,.12)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <CreditCard size={20} color="#FF7A00" />
                  </div>
                  <ChevronRight size={16} className="group-hover:text-[#FF7A00] group-hover:translate-x-1 transition-all mt-1" style={{ color: glass.textDimmer }} />
                </div>
                <h3 className="font-black uppercase italic text-sm tracking-tight mb-1" style={{ color: colors.textPrimary }}>Kat Vityèl NFC</h3>
                <p className="text-[11px] leading-relaxed" style={{ color: glass.textDim }}>Peye toupatou nan lemond avèk kat vityèl OZAMAPAY ou. Konpatib Google Pay ak Apple Pay.</p>
              </button>

              {/* Gift Cards */}
              <button
                onClick={() => setActiveTab('giftcards')}
                className="group relative overflow-hidden p-6 text-left transition-all oz-glass"
                style={{ borderRadius: 28, boxShadow: '0 12px 36px -16px rgba(0,0,0,.6)' }}
              >
                <div className="flex items-start justify-between mb-4">
                  <div style={{ width: 44, height: 44, borderRadius: 14, background: 'rgba(255,122,0,.12)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <ShoppingCart size={20} color="#FF7A00" />
                  </div>
                  <ChevronRight size={16} className="group-hover:text-[#FF7A00] group-hover:translate-x-1 transition-all mt-1" style={{ color: glass.textDimmer }} />
                </div>
                <h3 className="font-black uppercase italic text-sm tracking-tight mb-1" style={{ color: colors.textPrimary }}>Gift Cards</h3>
                <p className="text-[11px] leading-relaxed" style={{ color: glass.textDim }}>Achte Amazon, Apple, Google Play ak plis ankò dirèkteman ak balans OZAMAPAY ou.</p>
              </button>

              {/* Finance services */}
              <button
                onClick={() => setActiveTab('finance')}
                className="group relative overflow-hidden p-6 text-left transition-all oz-glass"
                style={{ borderRadius: 28, boxShadow: '0 12px 36px -16px rgba(0,0,0,.6)' }}
              >
                <div className="flex items-start justify-between mb-4">
                  <div style={{ width: 44, height: 44, borderRadius: 14, background: 'rgba(255,122,0,.12)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Landmark size={20} color="#FF7A00" />
                  </div>
                  <ChevronRight size={16} className="group-hover:text-[#FF7A00] group-hover:translate-x-1 transition-all mt-1" style={{ color: glass.textDimmer }} />
                </div>
                <h3 className="font-black uppercase italic text-sm tracking-tight mb-1" style={{ color: colors.textPrimary }}>Sèvis Finansye</h3>
                <p className="text-[11px] leading-relaxed" style={{ color: glass.textDim }}>Recharge MonCash, voye kòb Ayiti ak plis lòt sèvis finansye pou ou ak fanmi ou.</p>
              </button>
            </div>

          </div>
          </>
        )}

        {/* --- HISTORY SECTION --- */}
        {activeTab === 'history' && (
          <div className="animate-in slide-in-from-right duration-500" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
            <button onClick={() => setActiveTab('home')} className="mb-8 text-[#FF7A00] font-black italic uppercase text-[10px] flex items-center gap-2">
              <ChevronRight size={14} className="rotate-180" /> Retounen
            </button>
            <h2 className="text-4xl font-black italic uppercase tracking-wide mb-8 text-[var(--oz-text)]">Istorik Konplè</h2>
            <div className="space-y-3">
              {displayFeed.length === 0 ? (
                <p className="text-[var(--oz-text-sec)] text-xs italic text-center py-6 bg-[var(--oz-surface)] rounded-3xl border border-[var(--oz-border)] shadow-sm">
                  Pa gen okenn istwa tranzaksyon.
                </p>
              ) : (
                displayFeed.map((t: any, idx) => {
                  const isDebit = t.source === 'CARD'
                    ? t.type === 'AUTHORIZATION'
                    : t.type === 'WITHDRAWAL' || t.type === 'DEBIT' || t.type === 'sent' ||
                      t.type === 'PAYMENT' || t.type === 'CARD' ||
                      (t.type === 'TRANSFER' && t.senderWallet?.user?.email === user?.email);

                  const title = t.source === 'CARD'
                    ? txDisplayTitle(t)
                    : t.type === 'TOPUP' ? (t.method || 'Depot')
                    : t.type === 'WITHDRAWAL' ? (t.description || t.method || 'Retrè')
                    : t.type === 'PAYMENT' ? (txDisplayTitle(t) || 'Peman Visa')
                    : t.type === 'CARD' ? (txDisplayTitle(t) || 'Viz Kont')
                    : isDebit
                      ? (t.receiverWallet?.user?.name || t.receiverWallet?.user?.email || 'Destinatè')
                      : (t.senderWallet?.user?.name || t.senderWallet?.user?.email || 'Ozama User');

                  const merchantSrcH = txMerchantSource(t);
                  const showMerchantAvatarH = !!(merchantSrcH.merchant || merchantSrcH.narrative);

                  return (
                    <div key={t.id || idx} className="flex items-center justify-between p-6 bg-[var(--oz-surface)] border border-[var(--oz-border)] rounded-[28px] shadow-sm">
                      <div className="flex items-center gap-4">
                        {showMerchantAvatarH ? (
                          <MerchantAvatar merchant={merchantSrcH.merchant} narrative={merchantSrcH.narrative} isDark={isDark} size={48} />
                        ) : (
                          <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${isDebit ? 'bg-red-500 text-white' : 'bg-green-500 text-white'}`}>
                            {isDebit ? <ArrowUp size={18} /> : <ArrowDown size={18} />}
                          </div>
                        )}
                        <div>
                          <p className="font-black text-sm uppercase italic leading-none tracking-tight text-[var(--oz-text)]">
                            {title}
                          </p>
                          <p className="text-[9px] text-[var(--oz-text-sec)] font-bold uppercase mt-1">
                            {t.source === 'CARD' ? (t.type === 'AUTHORIZATION' ? 'Peman Kat' : 'Rechaj Kat') : t.type === 'TOPUP' ? 'Depot' : t.type === 'WITHDRAWAL' ? 'Retrè' : t.type === 'PAYMENT' ? 'Peman Visa' : t.type === 'CARD' ? 'Viz' : (isDebit ? 'Transfè' : 'Depo')} • {t.createdAt ? new Date(t.createdAt).toLocaleDateString('fr-FR') : ''}
                          </p>
                        </div>
                      </div>
                      <p className={`font-black italic text-base ${isDebit ? 'text-red-500' : 'text-[#00C566]'}`}>
                        {t.source === 'CARD'
                          ? `${isDebit ? '-' : '+'}$${Number(t.amount || 0).toFixed(2)}`
                          : `${isDebit ? '-' : '+'}${(t.amount || 0).toLocaleString()} HTG`}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
 
        {/* --- SEND MONEY BOTTOM-SHEET MODAL --- */}
{showSendModal && (
  <div className="fixed inset-0 z-[70] flex items-end justify-center" onClick={() => setShowSendModal(false)}>
    <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
    <div
      className="relative w-full max-w-lg rounded-t-3xl shadow-2xl oz-slideUp"
      style={{ background: glass.sheetBg, borderTop: `1px solid ${glass.border}`, backdropFilter: 'blur(28px)' }}
      onClick={e => e.stopPropagation()}
    >
      <div className="px-6 pt-6 pb-10">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-[16px] font-black italic uppercase tracking-[1px]" style={{ color: colors.textPrimary }}>Voye Lajan</h2>
          <button onClick={() => setShowSendModal(false)} className="w-8 h-8 rounded-xl flex items-center justify-center border" style={{ background: colors.background, color: colors.textSecondary, borderColor: colors.border }}>
            <X size={15} />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 mb-4">
          <p className="font-medium text-[11px]" style={{ color: colors.textSecondary }}>Kijan pou voye lajan bay yon lòt moun?</p>
          <VideoGuideBadge phrase="Kijan pou voye lajan bay yon lòt moun?" />
        </div>

        <div className="space-y-4">
          {/* RECIPIENT */}
          <div className="space-y-2">
            <label className="text-[10px] font-black uppercase tracking-[1.5px]" style={{ color: colors.textSecondary }}>EMAIL DESTINATÈ</label>
            <input
              className="w-full px-4 py-[14px] rounded-xl font-medium outline-none border text-[14px]"
              style={{ background: colors.background, borderColor: colors.border, color: colors.textPrimary }}
              placeholder="example@ozamapay.com"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
            />
          </div>

          {/* AMOUNT */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <label className="text-[10px] font-black uppercase tracking-[1.5px]" style={{ color: colors.textSecondary }}>MONTAN (HTG)</label>
              <span className="px-[6px] py-[2px] rounded-[4px] font-black text-[9px]" style={{ background: 'rgba(34,197,94,0.15)', color: colors.success }}>FRÈ: 0%</span>
            </div>
            <input
              className="w-full px-4 py-[14px] rounded-xl font-medium text-[14px] outline-none border"
              style={{ background: colors.background, borderColor: colors.border, color: colors.textPrimary }}
              placeholder="0.00"
              type="number"
              min="0"
              value={amount}
              onChange={(e) => { const val = e.target.value; if (Number(val) < 0) return; setAmount(val); }}
            />
          </div>

          {/* PIN */}
          <div className="space-y-2">
            <label className="text-[10px] font-black uppercase tracking-[1.5px]" style={{ color: colors.textSecondary }}>KÒD PIN SEKIRITE</label>
            <div className="flex items-center gap-2">
              <input
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={4}
                className="flex-1 px-4 py-[14px] rounded-xl font-medium text-[14px] outline-none border tracking-[6px]"
                style={{ background: colors.background, borderColor: colors.border, color: colors.textPrimary }}
                placeholder="••••"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
              <button
                type="button"
                onClick={() => setShowPin(p => !p)}
                className="w-[50px] h-[50px] rounded-xl flex items-center justify-center border flex-shrink-0"
                style={{ background: colors.background, borderColor: colors.border, color: colors.textSecondary }}
              >
                {showPin ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          {/* SUBMIT */}
          <button
            onClick={() => { handleSendMoney(recipient, amount, pin); setShowSendModal(false); }}
            className="w-full py-4 rounded-2xl font-black uppercase italic tracking-[1.5px] shadow-xl active:scale-95 transition-all text-[13px] text-white mt-2"
            style={{ background: colors.accent }}
          >
            Konfime Transfè
          </button>
        </div>
      </div>
    </div>
  </div>
)}
        {/* --- TOPUP SECTION --- */}
        {activeTab === 'topup' && (
          <div className="animate-in slide-in-from-bottom duration-500" style={{ paddingTop: 'calc(80px + env(safe-area-inset-top))' }}>
            <div style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 40, background: colors.background, paddingTop: 'env(safe-area-inset-top)' }}>
              <div className="flex items-center gap-2 px-6 pt-6 pb-4">
                <button onClick={() => setActiveTab('home')} className="w-10 h-10 rounded-xl flex items-center justify-center border flex-shrink-0 active:scale-90 transition-all" style={{ background: colors.surface, borderColor: colors.border }}>
                  <ChevronLeft size={20} style={{ color: colors.textPrimary }} />
                </button>
                <h2 className="font-black italic uppercase text-[16px] tracking-[1.5px]" style={{ color: colors.textPrimary }}>Topup</h2>
              </div>
            </div>
            <div style={{ height: 'calc(100vh - 80px - env(safe-area-inset-top))', overflowY: 'auto' }} className="px-6 pb-14">
            <div>

              {/* ── MonCash Otomatik ── */}
              <div className="mb-6">
                <div className="flex items-center gap-[6px] mb-2">
                  <Landmark size={16} style={{ color: colors.accent }} />
                  <h3 className="font-black italic uppercase text-[14px] tracking-[1px]" style={{ color: colors.textPrimary }}>MonCash Otomatik</h3>
                </div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="font-medium text-[11px]" style={{ color: colors.textSecondary }}>Kijan pou recharge kont ou otomatikman?</p>
                  <VideoGuideBadge phrase="Kijan pou recharge kont ou otomatikman?" />
                </div>
                <div className="rounded-[28px] border p-4 flex flex-col gap-1" style={{ background: colors.surface, borderColor: colors.border }}>
                  <div className="mb-2">
                    <label className="font-black italic uppercase text-[10px] tracking-[1px] mb-1 block" style={{ color: colors.textSecondary }}>Montan (HTG)</label>
                    <input
                      className="w-full rounded-xl border px-4 py-[13px] text-[15px] outline-none"
                      style={{ background: colors.background, borderColor: colors.border, color: colors.textPrimary }}
                      placeholder="Egzanp: 1000"
                      type="number"
                      min="0"
                      value={topUpAmount}
                      onChange={(e) => { const val = e.target.value; if (Number(val) < 0) return; setTopUpAmount(val); }}
                    />
                  </div>
                  {topUpAmount && Number(topUpAmount) > 0 && (() => {
                    const feeAmount = Math.round(Number(topUpAmount) * 0.089);
                    const amountAfterFee = Number(topUpAmount) - feeAmount;
                    return (
                      <div className="pt-2 border-t space-y-1 animate-in fade-in mb-2" style={{ borderColor: colors.border }}>
                        <div className="flex justify-between">
                          <span className="font-medium italic text-[10px]" style={{ color: colors.textSecondary }}>Frè 8.9%</span>
                          <span className="font-medium italic text-[10px]" style={{ color: colors.textSecondary }}>{feeAmount.toLocaleString()} HTG</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="font-black italic text-[10px]" style={{ color: colors.accent }}>Wap Resevwa</span>
                          <span className="font-black italic text-[10px]" style={{ color: colors.accent }}>{amountAfterFee.toLocaleString()} HTG</span>
                        </div>
                      </div>
                    );
                  })()}
                  {mccStatus === 'success' ? (
                    <div className="flex items-center gap-2" style={{ background: 'rgba(34,197,94,0.08)', border: `1px solid ${colors.success}`, borderRadius: 16, padding: '14px 16px' }}>
                      <CheckCircle2 size={18} style={{ color: colors.success, flexShrink: 0 }} />
                      <p className="font-bold text-[12px]" style={{ color: colors.success }}>Depo konfime ak siksè! ✅</p>
                    </div>
                  ) : mccStatus === 'pending' ? (
                    <div className="flex flex-col gap-2">
                      <button
                        disabled
                        className="w-full rounded-2xl font-black italic uppercase text-[13px] text-white tracking-[2px] flex items-center justify-center gap-2 opacity-60 cursor-not-allowed"
                        style={{ background: colors.accent, paddingTop: 16, paddingBottom: 16 }}
                      >
                        <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        Peman an kou...
                      </button>
                      <p className="font-medium italic text-[11px] text-center" style={{ color: colors.textSecondary }}>
                        Ouvri MonCash sou telefòn ou epi konfime peman an. Pa klike ankò.
                      </p>
                      <button
                        onClick={() => { setMccPaymentUrl(null); setMccStatus('idle'); setMccError(''); if (mccPollRef.current) clearInterval(mccPollRef.current); }}
                        className="font-medium italic text-[11px] text-center py-1 hover:opacity-70 transition-all"
                        style={{ color: colors.textSecondary }}
                      >
                        Anile
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        onClick={() => {
                          const tab = window.open('', '_blank');
                          setSelectedMethod('moncash'); setTopUpType('AUTOMATIC');
                          handlePaymentLogic(tab);
                        }}
                        disabled={topupLoading || !topUpAmount || Number(topUpAmount) <= 0}
                        className="w-full rounded-2xl font-black italic uppercase text-[13px] text-white tracking-[2px] active:scale-95 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                        style={{ background: colors.accent, paddingTop: 16, paddingBottom: 16 }}
                      >
                        {topupLoading ? <><span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Ap trete...</> : 'Depoze ak MonCash'}
                      </button>
                      {mccStatus === 'error' && mccError && (
                        <p className="font-medium text-[11px] text-center mt-2" style={{ color: colors.error }}>{mccError}</p>
                      )}
                    </>
                  )}
                  <p className="font-medium italic text-[11px] text-center mt-2" style={{ color: colors.textSecondary }}>
                    Sistèm otomatik — 8.9% frè aplike (6% OZAMAPAY + 2.9% MonCash), ou resevwa 91.1% nan depo a imedyatman apre peman konfime.
                  </p>
                </div>
              </div>

              {/* ── Depo Manyèl ── */}
              <div className="mb-6">
                <div className="flex items-center gap-[6px] mb-2">
                  <Upload size={16} style={{ color: colors.accent }} />
                  <h3 className="font-black italic uppercase text-[14px] tracking-[1px]" style={{ color: colors.textPrimary }}>Depo Manyèl</h3>
                </div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="font-medium text-[11px]" style={{ color: colors.textSecondary }}>Kijan pou recharge kont ou manyèlman?</p>
                  <VideoGuideBadge phrase="Kijan pou recharge kont ou manyèlman?" />
                </div>
                <BusinessHoursNotice />
                <div className="rounded-[28px] border p-4 flex flex-col gap-1" style={{ background: colors.surface, borderColor: colors.border }}>
                  <div className="mb-2">
                    <label className="font-black italic uppercase text-[10px] tracking-[1px] mb-1 block" style={{ color: colors.textSecondary }}>Montan (HTG)</label>
                    <input
                      className="w-full rounded-xl border px-4 py-[13px] text-[15px] outline-none"
                      style={{ background: colors.background, borderColor: colors.border, color: colors.textPrimary }}
                      placeholder="Egzanp: 2000"
                      type="number"
                      min="0"
                      value={topUpAmount}
                      onChange={(e) => { const val = e.target.value; if (Number(val) < 0) return; setTopUpAmount(val); }}
                    />
                  </div>
                  <div className="mb-2">
                    <label className="font-black italic uppercase text-[10px] tracking-[1px] mb-2 block" style={{ color: colors.textSecondary }}>Metòd</label>
                    <div className="flex gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
                      {/* USDT retire isit la — redirije sou "USDT Otomatik (TRC20)" pi ba, ki gen adrès pè-itilizatè + deteksyon otomatik. Rete disponib nan Metòd Retrè. */}
                      {paymentMethods.filter((m) => m.id !== 'usdt').map((m) => {
                        const isSel = selectedMethod === m.id && topUpType === 'MANUAL';
                        return (
                          <button
                            key={m.id}
                            onClick={() => { setSelectedMethod(m.id); setTopUpType('MANUAL'); }}
                            className="flex-shrink-0 flex flex-col items-center gap-[6px] rounded-xl py-[10px] px-[6px] transition-colors active:scale-95"
                            style={{
                              width: 76,
                              background: isSel ? 'rgba(255,122,0,0.08)' : colors.background,
                              border: `1.5px solid ${isSel ? colors.accent : colors.border}`,
                            }}
                          >
                            <img src={`/${m.img}`} className="w-10 h-10 object-contain" alt={m.label} />
                            <span className="font-black text-[9px] uppercase tracking-[0.5px] text-center leading-tight"
                              style={{ color: isSel ? colors.accent : colors.textSecondary }}>
                              {m.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {topUpType === 'MANUAL' && selectedMethod && (() => {
                    const method = paymentMethods.find(x => x.id === selectedMethod);
                    if (!method) return null;
                    return (
                      <div className="flex items-center gap-2 rounded-xl border px-2 py-2 mb-1" style={{ background: colors.background, borderColor: colors.border, marginTop: 4 }}>
                        <p className="flex-1 font-medium text-[11px] leading-4" style={{ color: colors.textSecondary }}>
                          Voye lajan sou:{' '}
                          <span className="font-black" style={{ color: colors.accent }}>{method.info}</span>
                        </p>
                        <button
                          onClick={() => copyToClipboard(method.info)}
                          className="flex items-center gap-1 rounded-xl border px-2 py-[5px] flex-shrink-0 active:scale-90 transition-all"
                          style={{ background: 'rgba(255,122,0,0.1)', borderColor: 'rgba(255,122,0,0.25)' }}
                        >
                          <Copy size={12} style={{ color: colors.accent }} />
                          <span className="font-black text-[10px] tracking-[0.5px]" style={{ color: colors.accent }}>Kopye</span>
                        </button>
                      </div>
                    );
                  })()}
                  {selectedMethod === 'moncash' && topUpType === 'MANUAL' && (
                    <div className="rounded-xl border px-3 py-3 flex flex-col items-center gap-2 mb-1 text-center" style={{ background: colors.background, borderColor: colors.border }}>
                      <p className="font-medium text-[11px]" style={{ color: colors.textSecondary }}>
                        Voye kantite + frè MonCash
                      </p>
                      <img src="/moncashqrcode.png" alt="QR Code MonCash" className="w-32 h-32 object-contain rounded-lg" />
                      <p className="font-medium text-[11px]" style={{ color: colors.accent }}>
                        Si ou itilize app MonCash, skane QR code a pou voye lajan an.
                      </p>
                    </div>
                  )}
                  {selectedMethod === 'bank' && topUpType === 'MANUAL' && (
                    <div className="rounded-xl border px-3 py-3 flex flex-col gap-2 mb-1" style={{ background: colors.background, borderColor: colors.border }}>
                      <div className="flex items-center gap-2">
                        <img src="/capitalbank.png" alt="Capital Bank" className="w-8 h-8 object-contain" />
                        <span className="font-black text-[12px] uppercase tracking-[0.5px]" style={{ color: colors.textPrimary }}>Capital Bank</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="font-medium text-[11px]" style={{ color: colors.textSecondary }}>Nimewo Kont</span>
                        <span className="font-black text-[12px]" style={{ color: colors.accent }}>1920222</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="font-medium text-[11px]" style={{ color: colors.textSecondary }}>Non</span>
                        <span className="font-black text-[12px]" style={{ color: colors.textPrimary }}>Ralph Olivier GREFFIN</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="font-medium text-[11px]" style={{ color: colors.textSecondary }}>Devise</span>
                        <span className="font-black text-[12px]" style={{ color: colors.textPrimary }}>USD</span>
                      </div>
                    </div>
                  )}
                  {selectedMethod === 'usdt' && topUpType === 'MANUAL' && (
                    <div className="rounded-xl border px-3 py-2 flex items-start gap-2 mb-1" style={{ background: 'rgba(239,68,68,0.08)', borderColor: 'rgba(239,68,68,0.25)' }}>
                      <span className="text-[13px] flex-shrink-0">⚠️</span>
                      <p className="font-black text-[9px] uppercase tracking-wide leading-relaxed" style={{ color: colors.error }}>TRC20 sèlman — Pa itilize ERC20 oswa BEP20!</p>
                    </div>
                  )}
                  <div className="mb-2">
                    <label className="font-black italic uppercase text-[10px] tracking-[1px] mb-1 block" style={{ color: colors.textSecondary }}>Referans / Kont Ou (opsyonèl)</label>
                    <input
                      className="w-full rounded-xl border px-4 py-[13px] text-[15px] outline-none"
                      style={{ background: colors.background, borderColor: colors.border, color: colors.textPrimary }}
                      placeholder="Nimewo kont/telefòn ou"
                      value={topupNote}
                      onChange={(e) => setTopupNote(e.target.value)}
                    />
                  </div>
                  <div className="mb-2">
                    <label className="font-black italic uppercase text-[10px] tracking-[1px] mb-2 block" style={{ color: colors.textSecondary }}>Foto Prèv Peman (Opsyonèl)</label>
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full flex items-center gap-2 rounded-xl px-4 py-[14px] active:scale-95 transition-all"
                      style={{
                        background: receipt ? 'rgba(34,197,94,0.06)' : colors.background,
                        border: `1.5px ${receipt ? 'solid' : 'dashed'} ${receipt ? colors.success : colors.border}`,
                      }}
                    >
                      {receipt ? (
                        <>
                          <CheckCircle2 size={20} style={{ color: colors.success }} />
                          <span className="font-medium text-[12px] flex-1 truncate text-left" style={{ color: colors.success }}>{receipt.name}</span>
                        </>
                      ) : (
                        <>
                          <Upload size={20} style={{ color: colors.textSecondary }} />
                          <span className="font-medium text-[12px]" style={{ color: colors.textSecondary }}>Chwazi Screenshot la</span>
                        </>
                      )}
                    </button>
                  </div>
                  {topUpAmount && Number(topUpAmount) > 0 && (() => {
                    const feeAmount = Math.round(Number(topUpAmount) * 0.06);
                    const amountAfterFee = Number(topUpAmount) - feeAmount;
                    return (
                      <div className="pt-2 border-t space-y-1 animate-in fade-in mb-2" style={{ borderColor: colors.border }}>
                        <div className="flex justify-between">
                          <span className="font-medium italic text-[10px]" style={{ color: colors.textSecondary }}>Frè 6%</span>
                          <span className="font-medium italic text-[10px]" style={{ color: colors.textSecondary }}>{feeAmount.toLocaleString()} HTG</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="font-black italic text-[10px]" style={{ color: colors.accent }}>Wap Resevwa</span>
                          <span className="font-black italic text-[10px]" style={{ color: colors.accent }}>{amountAfterFee.toLocaleString()} HTG</span>
                        </div>
                      </div>
                    );
                  })()}
                  <button
                    onClick={() => handlePaymentLogic()}
                    disabled={topupLoading || !(topUpAmount && selectedMethod && topUpType === 'MANUAL')}
                    className="w-full rounded-2xl font-black italic uppercase text-[13px] text-white tracking-[2px] active:scale-95 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                    style={{ background: colors.accent, paddingTop: 16, paddingBottom: 16 }}
                  >
                    {topupLoading ? <><span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Ap trete...</> : 'Soumèt Depo'}
                  </button>
                  <p className="font-medium italic text-[11px] text-center mt-2" style={{ color: colors.textSecondary }}>
                    Depo manyèl bezwen apwobasyon yon ajan OZAMAPAY.
                  </p>
                </div>
              </div>

              {/* ── USDT Otomatik (TRC20) ── */}
              <div className="mb-6">
                <div className="flex items-center gap-[6px] mb-2">
                  <Banknote size={16} style={{ color: colors.accent }} />
                  <h3 className="font-black italic uppercase text-[14px] tracking-[1px]" style={{ color: colors.textPrimary }}>USDT Otomatik (TRC20)</h3>
                </div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="font-medium text-[11px]" style={{ color: colors.textSecondary }}>Kijan pou depoze ak USDT?</p>
                  <VideoGuideBadge phrase="Kijan pou depoze ak USDT?" />
                </div>
                <div className="rounded-[28px] border p-4 flex flex-col gap-3" style={{ background: colors.surface, borderColor: colors.border }}>
                  <p className="font-medium text-[11px] leading-[16px]" style={{ color: colors.textSecondary }}>
                    Voye USDT (rezo TRC20 sèlman) sou adrès pèsonèl ou anba a — kredi otomatik apre ~20 konfimasyon, san admin.
                  </p>

                  {usdtAddressLoading ? (
                    <div className="flex items-center justify-center py-6">
                      <span className="w-5 h-5 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: colors.accent, borderTopColor: 'transparent' }} />
                    </div>
                  ) : usdtAddressError ? (
                    <div className="flex flex-col items-center gap-2 py-4">
                      <p className="font-medium text-[11px] text-center" style={{ color: colors.error }}>{usdtAddressError}</p>
                      <button
                        onClick={fetchUsdtDepositAddress}
                        className="flex items-center gap-1 rounded-xl border px-3 py-[6px] active:scale-95 transition-all"
                        style={{ background: 'rgba(255,122,0,0.1)', borderColor: 'rgba(255,122,0,0.25)' }}
                      >
                        <RefreshCw size={12} style={{ color: colors.accent }} />
                        <span className="font-black text-[10px] tracking-[0.5px]" style={{ color: colors.accent }}>Eseye ankò</span>
                      </button>
                    </div>
                  ) : usdtDepositAddress ? (
                    <>
                      <div className="flex flex-col items-center gap-2 py-2">
                        <div className="p-3 rounded-2xl border" style={{ background: colors.background, borderColor: colors.border }}>
                          <QRCodeSVG value={usdtDepositAddress.address} size={140} bgColor="transparent" fgColor={colors.textPrimary} />
                        </div>
                      </div>
                      <div className="flex items-center gap-2 rounded-xl border px-2 py-2" style={{ background: colors.background, borderColor: colors.border }}>
                        <p className="flex-1 font-medium text-[11px] leading-4 break-all" style={{ color: colors.textSecondary }}>
                          <span className="font-black" style={{ color: colors.accent }}>{usdtDepositAddress.address}</span>
                        </p>
                        <button
                          onClick={() => copyToClipboard(usdtDepositAddress.address)}
                          className="flex items-center gap-1 rounded-xl border px-2 py-[5px] flex-shrink-0 active:scale-90 transition-all"
                          style={{ background: 'rgba(255,122,0,0.1)', borderColor: 'rgba(255,122,0,0.25)' }}
                        >
                          <Copy size={12} style={{ color: colors.accent }} />
                          <span className="font-black text-[10px] tracking-[0.5px]" style={{ color: colors.accent }}>Kopye</span>
                        </button>
                      </div>
                      <div className="rounded-xl border px-3 py-2 flex items-start gap-2" style={{ background: 'rgba(239,68,68,0.08)', borderColor: 'rgba(239,68,68,0.25)' }}>
                        <span className="text-[13px] flex-shrink-0">⚠️</span>
                        <p className="font-black text-[9px] uppercase tracking-wide leading-relaxed" style={{ color: colors.error }}>Sèlman rezo TRC20 — pa voye sou ERC20 oswa BEP20, lajan ap pèdi nèt!</p>
                      </div>
                    </>
                  ) : null}
                </div>
              </div>

            </div>
            </div>
          </div>
        )}

        {/* --- WITHDRAW SECTION --- */}
        {activeTab === 'withdraw' && (
          <div className="oz-fadeUp" style={{ paddingTop: 'calc(80px + env(safe-area-inset-top))' }}>
            {/* fixed header */}
            <div style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 40, background: glass.headerBg, backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)', borderBottom: `1px solid ${glass.borderSubtle}`, paddingTop: 'env(safe-area-inset-top)' }}>
              <div className="flex items-center gap-3 px-5 pt-5 pb-4">
                <button
                  onClick={() => setActiveTab('home')}
                  className="flex items-center justify-center flex-shrink-0 active:scale-90 transition-all"
                  style={{ width: 38, height: 38, borderRadius: 12, background: glass.bg, border: `1px solid ${glass.border}`, backdropFilter: 'blur(12px)' }}
                >
                  <ChevronLeft size={18} color={colors.textPrimary} />
                </button>
                <h2 style={{ fontWeight: 700, fontStyle: 'italic', textTransform: 'uppercase', letterSpacing: '-0.01em', color: colors.textPrimary, fontSize: 18 }}>Retrè Lajan</h2>
              </div>
            </div>

            {/* scrollable body */}
            <div style={{ height: 'calc(100vh - 80px - env(safe-area-inset-top))', overflowY: 'auto' }} className="px-5 pb-20 space-y-4">

              {/* main form glass card */}
              <div className="oz-glass-strong" style={{ borderRadius: 26, padding: 20 }}>

                {/* section label */}
                <div className="flex items-center gap-2 mb-2">
                  <Banknote size={15} color="#FF7A00" />
                  <span style={{ fontWeight: 700, fontStyle: 'italic', textTransform: 'uppercase', letterSpacing: '-0.01em', color: colors.textPrimary, fontSize: 15 }}>Demand Retrè</span>
                </div>
                <BusinessHoursNotice />

                {/* amount label */}
                <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginBottom: 6 }}>
                  {withdrawIsIntl ? 'Montan (USD)' : 'Montan (HTG)'}
                </span>
                <input
                  className="w-full outline-none text-[15px]"
                  style={{ background: glass.inputBg, border: `1px solid ${glass.border}`, borderRadius: 14, padding: '13px 16px', color: colors.textPrimary }}
                  placeholder="0.00"
                  type="number"
                  min="0"
                  value={withdrawAmount}
                  onChange={(e) => { const val = e.target.value; if (Number(val) < 0) return; setWithdrawAmount(val); }}
                />

                {/* fee breakdown */}
                {withdrawAmount && Number(withdrawAmount) > 0 && (
                  <div className="mt-3 rounded-[14px] p-3 space-y-1" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}` }}>
                    <div className="flex justify-between items-center">
                      <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDimmer }}>Frais Ozama (2.0%)</span>
                      <span style={{ fontWeight: 700, fontSize: 11, color: glass.textDim }}>-{calculateFees(String(withdrawAmount)).fee} HTG</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: '#FF7A00' }}>Total Debite</span>
                      <span style={{ fontWeight: 700, fontSize: 12, color: '#FF7A00' }}>{(Number(withdrawAmount) + Number(calculateFees(String(withdrawAmount)).fee)).toLocaleString()} HTG</span>
                    </div>
                  </div>
                )}

                {/* method label */}
                <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginTop: 16, marginBottom: 10 }}>
                  Metòd Retrè
                </span>
                {/* method picker */}
                <div className="flex gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
                  {paymentMethods.map((m) => {
                    const isSel = withdrawMethod === m.id;
                    return (
                      <button
                        key={m.id}
                        onClick={() => setWithdrawMethod(m.id)}
                        className="flex-shrink-0 flex flex-col items-center gap-[6px] active:scale-95 transition-all"
                        style={{
                          width: 74,
                          padding: '10px 6px',
                          borderRadius: 16,
                          background: isSel ? 'rgba(255,122,0,.12)' : glass.bg,
                          border: `1.5px solid ${isSel ? 'rgba(255,122,0,.6)' : glass.borderSubtle}`,
                          backdropFilter: 'blur(12px)',
                        }}
                      >
                        <img src={`/${m.img}`} className="w-9 h-9 object-contain" alt={m.label} />
                        <span style={{ fontWeight: 700, fontSize: 8, textTransform: 'uppercase', letterSpacing: '.06em', textAlign: 'center', lineHeight: 1.3, color: isSel ? '#FF7A00' : glass.textDim }}>
                          {m.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* account info input */}
                <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginTop: 16, marginBottom: 6 }}>
                  Enfòmasyon Kont (email/nimewo/id/tag)
                </span>
                <input
                  className="w-full outline-none text-[14px]"
                  style={{ background: glass.inputBg, border: `1px solid ${glass.border}`, borderRadius: 14, padding: '13px 16px', color: colors.textPrimary }}
                  placeholder={withdrawMethod === 'bank' ? 'Nimewo Kont & Non Bank...' : 'Nimewo Telefòn oswa Tag...'}
                  value={withdrawAccountInfo}
                  onChange={(e) => setWithdrawAccountInfo(e.target.value)}
                />

                {/* bank-specific required fields */}
                {withdrawMethod === 'bank' && (
                  <div className="mt-4 space-y-3">
                    <div>
                      <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginBottom: 6 }}>
                        Non Konplet
                      </span>
                      <input
                        className="w-full outline-none text-[14px]"
                        style={{ background: glass.inputBg, border: `1px solid ${glass.border}`, borderRadius: 14, padding: '13px 16px', color: colors.textPrimary }}
                        placeholder="Non ak Siyati..."
                        value={withdrawFullName}
                        onChange={(e) => setWithdrawFullName(e.target.value)}
                      />
                    </div>

                    <div>
                      <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginBottom: 6 }}>
                        Devise
                      </span>
                      <div className="flex gap-2">
                        {(['HTG', 'USD'] as const).map((cur) => {
                          const isSel = withdrawBankCurrency === cur;
                          return (
                            <button
                              key={cur}
                              onClick={() => setWithdrawBankCurrency(cur)}
                              className="flex-1 active:scale-95 transition-all"
                              style={{
                                padding: '10px 0',
                                borderRadius: 12,
                                background: isSel ? 'rgba(255,122,0,.12)' : glass.bg,
                                border: `1.5px solid ${isSel ? 'rgba(255,122,0,.6)' : glass.borderSubtle}`,
                                color: isSel ? '#FF7A00' : glass.textDim,
                                fontWeight: 700,
                                fontSize: 12,
                              }}
                            >
                              {cur}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginBottom: 6 }}>
                        Detay Bank
                      </span>
                      <input
                        className="w-full outline-none text-[14px]"
                        style={{ background: glass.inputBg, border: `1px solid ${glass.border}`, borderRadius: 14, padding: '13px 16px', color: colors.textPrimary }}
                        placeholder="Non Bank, Nimewo Kont..."
                        value={withdrawBankDetails}
                        onChange={(e) => setWithdrawBankDetails(e.target.value)}
                      />
                    </div>

                    <p style={{ fontSize: 11, color: glass.textDimmer, lineHeight: 1.6 }}>
                      Retrè bank pran 2 jou ouvrab.
                    </p>
                  </div>
                )}

                {/* danger submit — glass with red border */}
                <button
                  onClick={handleWithdraw}
                  disabled={!(withdrawAmount && withdrawMethod && withdrawAccountInfo && (withdrawMethod !== 'bank' || (withdrawFullName && withdrawBankDetails)))}
                  className="w-full font-black italic uppercase active:scale-95 transition-all disabled:opacity-30 flex items-center justify-center gap-2 mt-5"
                  style={{
                    background: 'rgba(239,68,68,.08)',
                    border: '1px solid rgba(239,68,68,.45)',
                    borderRadius: 16,
                    color: '#EF4444',
                    fontSize: 12,
                    letterSpacing: '.12em',
                    padding: '14px 20px',
                    backdropFilter: 'blur(12px)',
                  }}
                >
                  <Banknote size={15} />
                  Mande Retrè
                </button>
              </div>

              {/* info note */}
              <div className="flex items-start gap-3" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}`, borderRadius: 18, padding: '14px 16px' }}>
                <Info size={15} color={glass.textDimmer} style={{ flexShrink: 0, marginTop: 1 }} />
                <p style={{ fontSize: 11, color: glass.textDimmer, lineHeight: 1.6 }}>
                  Retrè ka pran 15-30 minit. Frais 2% aplike sou tout retrè.
                </p>
              </div>

            </div>
          </div>
        )}

        {/* --- GLOBAL FINANCE SECTION --- */}
        {activeTab === 'finance' && !selectedFinanceService && (
          <div className="oz-fadeUp px-4" style={{ paddingTop: 'calc(24px + env(safe-area-inset-top))' }}>
            <div style={{ height: 'calc(100vh - 112px - env(safe-area-inset-top))', overflowY: 'auto', position: 'relative' }} className="pb-24">
              <p className="font-medium" style={{ color: glass.textDimmer, fontSize: 12, lineHeight: '18px', marginBottom: 20 }}>
                Echanj lajan ak Meru, Zelle, USDT, ak plis ankò. Chwazi yon sèvis pou kòmanse.
              </p>
              <div className="flex flex-col" style={{ gap: 10 }}>
                {[
                  { id: 'meru',    name: 'Meru',         desc: 'USD Transfer',     img: 'meru.png' },
                  { id: 'zelle',   name: 'Zelle',        desc: 'USD Transfer',     img: 'zelle.png' },
                  { id: 'cashapp', name: 'CashApp',      desc: 'USD Transfer',     img: 'cashapp.png' },
                  { id: 'natcash', name: 'Natcash',      desc: 'HTG Transfer',     img: 'natcash.png' },
                  { id: 'usdt',    name: 'USDT ONLY',    desc: 'TRC20 Network',    img: 'usdt.png' },
                  { id: 'gaming',  name: 'Gaming Topup', desc: 'Diamonds & Coins', img: 'gaming.png' },
                ].map(item => (
                  <button
                    key={item.id}
                    onClick={() => { setSelectedFinanceService(item); setFinanceType('BUY'); setFinanceDetails({ email: '', tag: '', amount: '', currency: 'USD', gameId: '', gamePack: '' }); setFinanceReceipt(null); }}
                    className="oz-glass flex items-center justify-between active:scale-95 transition-all"
                    style={{ borderRadius: 24, padding: 16, gap: 16 }}
                  >
                    <div className="flex items-center flex-1" style={{ gap: 14 }}>
                      <div style={{ width: 52, height: 52, borderRadius: 14, background: glass.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1px solid ${glass.borderSubtle}`, flexShrink: 0 }}>
                        <img src={`/${item.img}`} alt="" style={{ width: 36, height: 36, objectFit: 'contain' }} />
                      </div>
                      <div>
                        <p className="font-black italic uppercase" style={{ color: colors.textPrimary, fontSize: 14, letterSpacing: 0.5, marginBottom: 3 }}>{item.name}</p>
                        <p className="font-medium" style={{ color: glass.textDimmer, fontSize: 12 }}>{item.desc}</p>
                      </div>
                    </div>
                    <ChevronRight size={18} style={{ color: glass.textDimmer, flexShrink: 0 }} />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
 
        {/* --- SERVICE DETAIL --- */}
        {(() => {
          if (activeTab !== 'finance' || !selectedFinanceService) return null;
          const svcId = selectedFinanceService.id;
          const isGaming = svcId === 'gaming';
          const isUsdt = svcId === 'usdt';
          const finAcct = FINANCE_ACCOUNTS[svcId];
          const amountLabel = isUsdt ? 'Montan (USDT)' : 'Montan (USD)';
          const finSubmitDisabled = financeLoading
            || !(parseFloat(financeDetails.amount) > 0)
            || (!isGaming && !financeDetails.email.trim())
            || (isGaming && (!financeDetails.gamePack || !financeDetails.gameId.trim()))
            || (financeType === 'BUY' && !financeReceipt);
          return (
            <div className="oz-fadeUp" style={{ paddingTop: 'calc(152px + env(safe-area-inset-top))' }}>
              {/* Fixed detail header */}
              <div style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 40, background: glass.headerBg, backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)', borderBottom: `1px solid ${glass.borderSubtle}`, paddingTop: 'env(safe-area-inset-top)' }} className="px-4 pt-4 pb-4">
                {/* Back + logo + name */}
                <div className="flex items-center mb-4" style={{ gap: 8 }}>
                  <button
                    onClick={() => { setSelectedFinanceService(null); setFinanceReceipt(null); }}
                    className="flex items-center active:scale-90 transition-all"
                    style={{ gap: 4 }}
                  >
                    <ChevronLeft size={16} color={glass.textDim} />
                    <span className="font-black italic uppercase" style={{ color: glass.textDim, fontSize: 11, letterSpacing: 0.5 }}>Tounen Sèvis</span>
                  </button>
                  <div style={{ width: 34, height: 34, borderRadius: 11, background: glass.bgStrong, display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1px solid ${glass.border}`, marginLeft: 8, marginRight: 8, flexShrink: 0 }}>
                    <img src={`/${selectedFinanceService.img}`} alt="" style={{ width: 24, height: 24, objectFit: 'contain' }} />
                  </div>
                  <p className="font-black italic uppercase flex-1" style={{ color: colors.textPrimary, fontSize: 15, letterSpacing: 1 }}>{selectedFinanceService.name}</p>
                </div>
                {/* BUY / SELL segmented control */}
                <div className="flex" style={{ background: glass.bg, borderRadius: 12, padding: 4, border: `1px solid ${glass.border}` }}>
                  <button
                    onClick={() => setFinanceType('BUY')}
                    className="flex-1 flex items-center justify-center transition-all"
                    style={{ paddingTop: 10, paddingBottom: 10, borderRadius: 10, background: financeType === 'BUY' ? 'linear-gradient(135deg,#FF7A00,#FF6B00)' : 'transparent' }}
                  >
                    <span className="font-black italic uppercase" style={{ fontSize: 11, letterSpacing: 0.5, color: financeType === 'BUY' ? '#fff' : glass.textDimmer }}>Achte / Depoze</span>
                  </button>
                  <button
                    onClick={() => setFinanceType('SELL')}
                    className="flex-1 flex items-center justify-center transition-all"
                    style={{ paddingTop: 10, paddingBottom: 10, borderRadius: 10, background: financeType === 'SELL' ? 'linear-gradient(135deg,#FF7A00,#FF6B00)' : 'transparent' }}
                  >
                    <span className="font-black italic uppercase" style={{ fontSize: 11, letterSpacing: 0.5, color: financeType === 'SELL' ? '#fff' : glass.textDimmer }}>Vann / Retire</span>
                  </button>
                </div>
              </div>

              {/* Scrollable form */}
              <div style={{ height: 'calc(100vh - 240px - env(safe-area-inset-top))', overflowY: 'auto' }} className="pb-24 px-4 space-y-4">

                {/* Account info card — BUY only, non-USDT (depo USDT BUY redirije pi ba, pa gen adrès pèsonèl fiks ankò) */}
                {financeType === 'BUY' && finAcct && !isUsdt && (
                  <div style={{ background: 'rgba(255,122,0,.07)', borderRadius: 20, padding: 16, border: '1px solid rgba(255,122,0,.2)' }}>
                    <span style={{ fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '.14em', fontSize: 9, color: glass.textDim, display: 'block', marginBottom: 8 }}>Voye lajan sou kont OZAMAPAY sa a</span>
                    <p className="font-medium" style={{ color: glass.textDim, fontSize: 11, marginBottom: 6 }}>{finAcct.label}</p>
                    <div className="flex items-center" style={{ gap: 10 }}>
                      <p className="font-black flex-1" style={{ color: '#FF7A00', fontSize: 13, wordBreak: 'break-all' }}>{finAcct.info}</p>
                      <button
                        onClick={() => copyToClipboard(finAcct.info)}
                        className="flex items-center active:scale-90 transition-all flex-shrink-0"
                        style={{ gap: 4, paddingLeft: 10, paddingRight: 10, paddingTop: 6, paddingBottom: 6, borderRadius: 12, background: 'rgba(255,122,0,.15)', border: '1px solid rgba(255,122,0,.3)' }}
                      >
                        <Copy size={12} color="#FF7A00" />
                        <span className="font-black" style={{ color: '#FF7A00', fontSize: 10, letterSpacing: 0.5 }}>Kopye</span>
                      </button>
                    </div>
                    {finAcct.warning && (
                      <p className="font-black" style={{ color: '#EF4444', fontSize: 11, marginTop: 8 }}>{finAcct.warning}</p>
                    )}
                  </div>
                )}

                {/* Depo USDT (BUY) — pa gen plis opsyon manyèl, redirije sou "USDT Otomatik (TRC20)" (adrès pè-itilizatè, deteksyon otomatik) */}
                {financeType === 'BUY' && isUsdt && (
                  <div style={{ background: 'rgba(255,122,0,.07)', borderRadius: 20, padding: 16, border: '1px solid rgba(255,122,0,.2)' }}>
                    <span style={{ fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '.14em', fontSize: 9, color: glass.textDim, display: 'block', marginBottom: 8 }}>Depo USDT — Itilize Opsyon Otomatik</span>
                    <p className="font-medium" style={{ color: glass.textDim, fontSize: 12, lineHeight: 1.5 }}>
                      Pou depo USDT, ale nan &ldquo;USDT Otomatik (TRC20)&rdquo; nan paj Top-up — ou gen yon adrès pèsonèl ki kredite kont ou otomatikman apre ~20 konfimasyon, san atann apwobasyon.
                    </p>
                    <button
                      onClick={() => { setSelectedFinanceService(null); setActiveTab('topup'); }}
                      className="w-full flex items-center justify-center active:scale-95 transition-all"
                      style={{ background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', borderRadius: 14, paddingTop: 14, paddingBottom: 14, marginTop: 14 }}
                    >
                      <span className="font-black italic uppercase text-white" style={{ fontSize: 12, letterSpacing: 1 }}>Ale nan USDT Otomatik →</span>
                    </button>
                  </div>
                )}

                {/* Rès fòm lan (Montan, Email/Adrès, Upload, Soumèt) — kache pou Depo USDT (BUY), ki redirije pi wo a */}
                {!(financeType === 'BUY' && isUsdt) && (
                <>
                {/* Amount field */}
                <div>
                  <span style={{ fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginBottom: 8 }}>{amountLabel}</span>
                  <input
                    className="w-full outline-none font-medium"
                    style={{ background: glass.inputBg, borderRadius: 14, border: `1px solid ${glass.border}`, paddingLeft: 16, paddingRight: 16, paddingTop: 13, paddingBottom: 13, fontSize: 15, color: colors.textPrimary }}
                    placeholder="0.00"
                    type="number"
                    min="0"
                    value={financeDetails.amount}
                    onChange={(e) => { const val = e.target.value; if (Number(val) < 0) return; setFinanceDetails({...financeDetails, amount: val}); }}
                  />
                </div>

                {/* Fee row */}
                <div className="flex justify-between" style={{ paddingLeft: 2, paddingRight: 2 }}>
                  <span className="font-medium italic" style={{ color: glass.textDimmer, fontSize: 11 }}>
                    Frè Echanj: <span className="font-black" style={{ color: '#FF7A00' }}>6%</span>
                  </span>
                  <span className="font-medium italic" style={{ color: glass.textDimmer, fontSize: 11 }}>
                    To: <span className="font-black" style={{ color: '#FF7A00' }}>1 USD = {exchangeRate} HTG</span>
                  </span>
                </div>

                {/* Gaming chips + Player ID — or Email/Account field */}
                {isGaming ? (
                  <>
                    <div>
                      <span style={{ fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginBottom: 10 }}>Chwazi Jwèt</span>
                      <div className="flex flex-wrap" style={{ gap: 8 }}>
                        {['Free Fire', 'PUBG Mobile', 'Call of Duty'].map(g => (
                          <button
                            key={g}
                            onClick={() => setFinanceDetails({...financeDetails, gamePack: g})}
                            className="active:scale-95 transition-all"
                            style={financeDetails.gamePack === g
                              ? { paddingLeft: 14, paddingRight: 14, paddingTop: 9, paddingBottom: 9, borderRadius: 14, background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', border: '1.5px solid #FF7A00' }
                              : { paddingLeft: 14, paddingRight: 14, paddingTop: 9, paddingBottom: 9, borderRadius: 14, background: glass.bg, border: `1px solid ${glass.border}` }}
                          >
                            <span className="font-black" style={{ color: financeDetails.gamePack === g ? '#fff' : glass.textDim, fontSize: 12 }}>{g}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <span style={{ fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginBottom: 8 }}>Player ID</span>
                      <input
                        className="w-full outline-none font-medium"
                        style={{ background: glass.inputBg, borderRadius: 14, border: `1px solid ${glass.border}`, paddingLeft: 16, paddingRight: 16, paddingTop: 13, paddingBottom: 13, fontSize: 14, color: colors.textPrimary }}
                        value={financeDetails.gameId}
                        onChange={(e) => setFinanceDetails({...financeDetails, gameId: e.target.value})}
                        placeholder="ID jwè ou (egz: 123456789)"
                        inputMode="numeric"
                      />
                    </div>
                  </>
                ) : (
                  <div>
                    <span style={{ fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginBottom: 8 }}>
                      {isUsdt ? 'Adrès TRC20 Ou' : 'Email / Kont Ou'}
                    </span>
                    <input
                      className="w-full outline-none font-medium"
                      style={{ background: glass.inputBg, borderRadius: 14, border: `1px solid ${glass.border}`, paddingLeft: 16, paddingRight: 16, paddingTop: 13, paddingBottom: 13, fontSize: 14, color: colors.textPrimary }}
                      value={financeDetails.email}
                      onChange={(e) => setFinanceDetails({...financeDetails, email: e.target.value})}
                      placeholder={isUsdt ? 'Adrès TRC20 pou resevwa' : 'email@exemple.com'}
                      type={isUsdt ? 'text' : 'email'}
                      autoComplete="off"
                    />
                  </div>
                )}

                {/* Upload box */}
                <div>
                  <span style={{ fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginBottom: 8 }}>
                    {financeType === 'SELL' ? 'Screenshot Tranzaksyon (opsyonèl)' : 'Screenshot Prèv Peman (obligatwa)'}
                  </span>
                  <button
                    onClick={() => financeFileInputRef.current?.click()}
                    className="w-full flex flex-col items-center active:scale-95 transition-all"
                    style={financeReceipt
                      ? { borderRadius: 16, border: '1.5px solid rgba(34,197,94,.5)', padding: 24, gap: 8, background: 'rgba(34,197,94,.07)' }
                      : { borderRadius: 16, border: `1.5px dashed ${glass.border}`, padding: 24, gap: 8, background: glass.inputBg }}
                  >
                    {financeReceipt ? (
                      <>
                        <CheckCircle2 size={28} color="#22C55E" />
                        <span className="font-medium" style={{ color: '#22C55E', fontSize: 11, textAlign: 'center' }}>{financeReceipt.name}</span>
                      </>
                    ) : (
                      <>
                        <Upload size={28} color={glass.textDimmer} />
                        <span className="font-black italic uppercase" style={{ color: glass.textDimmer, fontSize: 11, letterSpacing: 0.5, textAlign: 'center' }}>Chwazi Screenshot la</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Submit button */}
                <button
                  onClick={handleFinanceSubmit}
                  disabled={finSubmitDisabled}
                  className={`w-full flex items-center justify-center active:scale-95 transition-all${finSubmitDisabled ? '' : ' oz-glowPulse'}`}
                  style={{ background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', borderRadius: 18, paddingTop: 18, paddingBottom: 18, marginTop: 4, opacity: finSubmitDisabled ? 0.35 : 1 }}
                >
                  {financeLoading
                    ? <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    : <span className="font-black italic uppercase text-white" style={{ fontSize: 13, letterSpacing: 1.5 }}>Egzekite Lòd {selectedFinanceService.name}</span>
                  }
                </button>
                </>
                )}

              </div>
            </div>
          );
        })()}
        {/* --- CARDS SECTION --- */}
        {activeTab === 'cards' && (
          <div className="oz-fadeUp px-5 lg:px-0" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
            {!cardsFetchAttempted ? (
              /* ===== PREMYE CHAJMAN — GET /v1/cards/my-cards poko reponn, pa
                 konkli anyen sou kat kliyan an ankò (evite flash "kreye kat") ===== */
              <div className="pt-0 lg:max-w-[700px] lg:mx-auto lg:py-10 flex items-center justify-center" style={{ minHeight: 320 }}>
                <span className="w-9 h-9 border-[3px] border-[#FF7A00] border-t-transparent rounded-full animate-spin" />
              </div>
            ) : cardFetchError ? (
              /* ===== FETCH ECHWE — kèlkeswa si nou te deja konnen yon kat, my-cards
                 rete sous verite a: nou pa afiche fòm kreyasyon sou yon echèk rezo ===== */
              <div className="pt-0 lg:max-w-[700px] lg:mx-auto lg:py-10 oz-fadeUp">
                <p className="font-black italic uppercase text-[24px] tracking-[1.5px] pt-6 mb-6" style={{ color: colors.textPrimary }}>Kat Vityèl</p>
                <div className="oz-glass mb-4" style={{ borderRadius: 24, padding: 24, borderColor: 'rgba(239,68,68,.35)' }}>
                  <div className="flex items-start gap-3 mb-6">
                    <div className="w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: 'rgba(239,68,68,.12)' }}>
                      <AlertTriangle size={20} color="#EF4444" />
                    </div>
                    <div>
                      <p className="font-bold text-[13px] mb-1 text-white">Erè chajman kat</p>
                      <p className="font-medium text-[12px] leading-[18px]" style={{ color: glass.textDim }}>
                        Nou pa t kapab chaje enfòmasyon kat ou a. Eseye ankò.
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={handleCardRetry}
                    disabled={cardRetryLoading}
                    className="w-full rounded-2xl font-black italic uppercase text-[13px] text-white tracking-[2px] py-4 flex items-center justify-center gap-2 active:scale-95 transition-all"
                    style={{ background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', opacity: cardRetryLoading ? 0.6 : 1 }}
                  >
                    {cardRetryLoading
                      ? <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      : <><RefreshCw size={16} color="#FFFFFF" /> ESEYE ANKÒ</>
                    }
                  </button>
                </div>
              </div>
            ) : myCards.length === 0 ? (
              /* ===== NO CARD — CREATION FORM (my-cards konfime, san erè: kliyan an vrèman pa gen kat) ===== */
              <div className="pt-0 lg:max-w-[700px] lg:mx-auto lg:py-10">
                <p className="font-black italic uppercase text-[24px] tracking-[1.5px] pt-6 pb-0 mb-6" style={{ color: colors.textPrimary }}>Kat Vityèl</p>
                {/* Card image: borderRadius 0 per spec */}
                <div className="relative w-full mb-4" style={{ aspectRatio: '1.586', borderRadius: 0 }}>
                  <img src="/carte_for_the_app.png" alt="OZAMA Card" className="w-full h-full object-cover" />
                </div>
                {/* Chwazi tip kat */}
                <div className="flex gap-3 mb-4">
                  {CARD_PROVIDER_OPTIONS.map((opt) => (
                    <button
                      key={opt.key}
                      onClick={() => setSelectedCreateProvider(opt.key)}
                      className="flex-1 text-left active:scale-95 transition-all"
                      style={{
                        borderRadius: 20,
                        padding: 14,
                        background: selectedCreateProvider === opt.key ? 'rgba(255,122,0,.12)' : glass.inputBg,
                        border: `1.5px solid ${selectedCreateProvider === opt.key ? '#FF7A00' : glass.border}`,
                      }}
                    >
                      <p className="font-bold text-[12px] text-white mb-[2px]">{opt.label}</p>
                      <p className="font-medium text-[10px]" style={{ color: glass.textDim }}>{opt.sublabel}</p>
                    </button>
                  ))}
                </div>
                {/* Create form */}
                <div className="oz-glass-strong mb-4" style={{ borderRadius: 24, padding: 16 }}>
                  <div className="flex justify-between items-center mb-2">
                    <p className="font-bold text-[14px] text-white">{selectedCreateProvider === 'STROWALLET_NFC' ? 'KREYE KAT VISA' : 'KREYE KAT MASTERCARD EUR'}</p>
                    <span className="font-bold text-[10px] px-[10px] py-[3px] rounded-full" style={{ background: '#B8E832', color: '#000000' }}>
                      {selectedCreateProvider === 'STROWALLET_NFC'
                        ? (!pricing.renaissancePricingEnabled || pricing.isFounderFreeCard ? 'GRATIS' : `${cardCreateTotalHtg} HTG`)
                        : 'GRATIS'}
                    </span>
                  </div>
                  <p className="font-medium text-[12px] mb-4 leading-[18px]" style={{ color: '#FF7A00' }}>
                    {selectedCreateProvider === 'STROWALLET_NFC'
                      ? (!pricing.renaissancePricingEnabled
                          ? 'Kreye kat VISA ou GRATIS — OZAMAPAY peye frè kreye a pou ou!'
                          : pricing.isFounderFreeCard
                            ? `Kat VISA ou GRATIS — kado OZAMAPAY pou ou kòm manm fondatè, ak $${pricing.cardInitialBalanceUsd} ladan l!`
                            : `Kreye kat VISA ou pou ${cardCreateTotalHtg} HTG — ak $${pricing.cardInitialBalanceUsd} ladan l!`)
                      : 'Kreye kat Mastercard EUR ou GRATIS — kat la kreye vid, ou rechaje l apre.'}
                  </p>
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <p className="font-medium text-[11px]" style={{ color: glass.textDim }}>Kijan pou kreye kat ou?</p>
                    <VideoGuideBadge phrase="Kijan pou kreye kat VISA ou?" />
                  </div>
                  {selectedCreateProvider === 'STROWALLET_NFC' && (
                    pricing.renaissancePricingEnabled && pricing.isFounderFreeCard ? (
                      <div className="rounded-2xl px-4 py-[12px] mb-4 text-center" style={{ background: glass.inputBg, border: `1px solid ${glass.border}` }}>
                        <span className="font-bold text-[14px]" style={{ color: colors.textPrimary }}>${pricing.cardInitialBalanceUsd} USD — kado manm fondatè</span>
                      </div>
                    ) : (
                      <>
                        <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDim, display: 'block', marginBottom: 6 }}>
                          {pricing.renaissancePricingEnabled
                            ? `Depo Total (Min. $${pricing.cardInitialBalanceUsd ?? 3} USD enkli nan ${pricing.cardCreationFeeHtg} HTG)`
                            : 'Depo Inisyal (Min. $3 USD)'}
                        </span>
                        <div className="flex items-center w-full rounded-2xl px-4 py-[12px] mb-4" style={{ background: glass.inputBg, border: `1px solid ${glass.border}` }}>
                          <span className="font-bold text-[16px] mr-[6px]" style={{ color: glass.textDim }}>$</span>
                          <input
                            type="number"
                            min="3"
                            value={cardCreateAmount}
                            onChange={(e) => { const val = e.target.value; if (Number(val) < 0) return; setCardCreateAmount(val); }}
                            className="flex-1 outline-none font-bold text-[18px]"
                            style={{ background: 'transparent', color: colors.textPrimary }}
                            placeholder="3"
                          />
                          <span className="font-medium text-[13px]" style={{ color: glass.textDim }}>USD</span>
                        </div>
                      </>
                    )
                  )}
                  <button
                    onClick={() => {
                      if (cardCreateLoading) return;
                      const amt = Number(cardCreateAmount);
                      if (selectedCreateProvider === 'STROWALLET_NFC') {
                        if (!amt || amt < 3) { alert('Montan minim se $3 USD'); return; }
                        setCardConfirmContext({ source: 'main', provider: 'STROWALLET_NFC', amountUsd: amt });
                        return;
                      }
                      executeCardCreation('BSICARDS_MASTERCARD_EUR', amt, 'main');
                    }}
                    disabled={cardCreateLoading}
                    className="w-full rounded-2xl font-black italic uppercase text-[13px] text-white tracking-[2px] py-4 flex items-center justify-center gap-2 active:scale-95 transition-all oz-glowPulse"
                    style={{ background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', opacity: cardCreateLoading ? 0.6 : 1 }}
                  >
                    {cardCreateLoading
                      ? <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      : <><Zap size={16} color="#FFFFFF" /> {
                          selectedCreateProvider === 'STROWALLET_NFC' && pricing.renaissancePricingEnabled && !pricing.isFounderFreeCard
                            ? `KREYE KAT — ${cardCreateTotalHtg} HTG`
                            : 'KREYE KAT GRATIS'
                        }</>
                    }
                  </button>
                </div>
              </div>
            ) : virtualCard?.status === 'TERMINATED' ? (
              /* ===== TERMINATED CARD ===== */
              <div className="pt-0 lg:max-w-[700px] lg:mx-auto lg:py-10 oz-fadeUp">
                <p className="font-black italic uppercase text-[24px] tracking-[1.5px] pt-6 mb-6" style={{ color: colors.textPrimary }}>Kat Vityèl</p>
                {/* Card image: dim + terminated overlay */}
                <div className="relative w-full mb-4" style={{ aspectRatio: '1.586', borderRadius: 0 }}>
                  <img src="/carte_for_the_app.png" alt="OZAMA Card" className="w-full h-full object-cover" style={{ opacity: 0.4 }} />
                  <div className="absolute inset-0 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.5)' }}>
                    <span className="font-bold text-[11px] uppercase tracking-[2px] text-white px-4 py-2 rounded-full" style={{ background: '#EF4444' }}>DEZAKTIVE</span>
                  </div>
                </div>
                {/* Terminated info card */}
                <div className="oz-glass mb-4" style={{ borderRadius: 24, padding: 24, borderColor: 'rgba(239,68,68,.35)' }}>
                  <div className="flex items-start gap-3 mb-6">
                    <div className="w-11 h-11 rounded-2xl flex items-center justify-center flex-shrink-0" style={{ background: 'rgba(239,68,68,.12)' }}>
                      <X size={20} color="#EF4444" />
                    </div>
                    <div>
                      <p className="font-bold text-[13px] mb-1 text-white">Kat Dezaktive</p>
                      <p className="font-medium text-[12px] leading-[18px]" style={{ color: glass.textDim }}>
                        Kat ou a te dezaktive. Kreye yon nouvo kat Visa gratis kounye a.
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setMyCards((prev) => prev.filter((_, i) => i !== selectedCardIndex))}
                    className="w-full rounded-2xl font-black italic uppercase text-[13px] text-white tracking-[2px] py-4 flex items-center justify-center gap-2 active:scale-95 transition-all oz-glowPulse"
                    style={{ background: 'linear-gradient(135deg,#FF7A00,#FF6B00)' }}
                  >
                    <Zap size={16} color="#FFFFFF" /> KREYE NOUVO KAT
                  </button>
                </div>
              </div>
            ) : (
              /* ===== ACTIVE / FROZEN CARD ===== */
              <>
                {/* ── MOBILE LAYOUT ── */}
                <div className="lg:hidden animate-in fade-in duration-500" style={{ paddingTop: 'calc(63vw + 248px + env(safe-area-inset-top))' }}>

                  {/* FIXED TOP SECTION */}
                  <div style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 40, background: glass.headerBg, backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)', paddingTop: 'env(safe-area-inset-top)' }}>
                    {/* Page title */}
                    <p className="font-black italic uppercase text-[24px] tracking-[1.5px] px-5 pt-6 pb-0" style={{ color: colors.textPrimary }}>Kat Vityèl</p>

                    {/* Pil kat: kat aktif la devan, lòt(y) kat parèt an pati dèyè li — tap/swipe pou chanje */}
                    <div className="mx-5 mt-2 mb-4">
                      <CardStackView
                        cards={myCards}
                        activeIndex={selectedCardIndex}
                        onSelectIndex={(i) => { setSelectedCardIndex(i); setShowCardDetails(false); }}
                        peek={12}
                        radius={0}
                        showCardDetails={showCardDetails}
                      />
                      {CARD_PROVIDER_OPTIONS.some((opt) => !myCards.some((c: any) => c.provider === opt.key)) && (
                        <button
                          onClick={() => setShowAddCardFlow(true)}
                          className="flex items-center justify-center gap-[6px] mx-auto mt-3 active:scale-95 transition-all"
                          style={{ padding: '7px 14px', borderRadius: 999, background: glass.inputBg, border: `1px solid ${glass.border}` }}
                        >
                          <PlusCircle size={13} color={glass.textDim} />
                          <span className="font-bold text-[10px] uppercase tracking-[1px]" style={{ color: glass.textDim }}>Ajoute yon lòt kat</span>
                        </button>
                      )}
                    </div>

                    {/* Action buttons + balance */}
                    <div className="px-5">
                      {/* Action row */}
                      <div className="flex justify-between items-center mb-4">
                        {[
                          { key: 'info',     label: 'WÈ INFO',  isActive: showCardDetails },
                          { key: 'recharge', label: 'RECHARGE', isActive: false },
                          { key: 'freeze',   label: 'BLOKE',    isActive: virtualCard?.status === 'FROZEN' },
                        ].map((btn) => (
                          <button
                            key={btn.key}
                            onClick={async () => {
                              if (btn.key === 'recharge') { setShowRechargeModal(true); return; }
                              if (btn.key === 'info') { if (showCardDetails) { setShowCardDetails(false); return; } fetchSecretDetails(); return; }
                              if (btn.key === 'freeze') {
                                try {
                                  const token = localStorage.getItem('token');
                                  const currentBackendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || backendUrl;
                                  const endpoint = virtualCard?.status === 'FROZEN' ? 'unfreeze' : 'freeze';
                                  const res = await fetch(`${currentBackendUrl}/v1/cards/${endpoint}`, { method: 'POST', headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cardId: virtualCard?.cardId }) });
                                  const data = await res.json();
                                  if (res.ok) { updateVirtualCard((prev: any) => ({ ...prev, status: endpoint === 'freeze' ? 'FROZEN' : 'ACTIVE' })); alert(endpoint === 'freeze' ? 'Kat bloke!' : 'Kat debloke!'); }
                                  else { alert(data.message || 'Erè'); }
                                } catch { alert('Erè koneksyon'); }
                              }
                            }}
                            className="flex flex-col items-center gap-[6px] flex-1"
                          >
                            <div
                              className="w-14 h-14 rounded-2xl flex items-center justify-center transition-all"
                              style={btn.isActive
                                ? { background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', border: '1.5px solid #FF7A00' }
                                : { background: glass.bg, border: `1.5px solid ${glass.border}`, backdropFilter: 'blur(12px)' }}
                            >
                              {btn.key === 'info' && secretDetailsLoading
                                ? <span className="w-5 h-5 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: btn.isActive ? glass.textDimmer : '#FF7A00', borderTopColor: 'transparent' }} />
                                : btn.key === 'info' && showCardDetails
                                ? <EyeOff size={22} color="#FFFFFF" />
                                : btn.key === 'info'
                                ? <Eye size={22} color="#FF7A00" />
                                : btn.key === 'recharge'
                                ? <Zap size={22} color={btn.isActive ? '#FFFFFF' : '#FF7A00'} />
                                : btn.key === 'freeze' && btn.isActive
                                ? <Unlock size={22} color="#FFFFFF" />
                                : <Lock size={22} color="#FF7A00" />
                              }
                            </div>
                            <p className="font-bold text-[8px] uppercase tracking-[1px] text-white">{btn.label}</p>
                          </button>
                        ))}
                      </div>
                      {/* Balance card */}
                      <div className="flex items-center justify-between rounded-[24px] px-6 py-4 mb-4" style={{ background: 'rgba(255,122,0,.1)', border: '1px solid rgba(255,122,0,.25)', backdropFilter: 'blur(16px)' }}>
                        <div>
                          <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: '#FF7A00', display: 'block', marginBottom: 4 }}>Balans Kat</span>
                          <p>
                            <span className="font-bold text-[28px] text-white">{getCurrencySymbol(virtualCard?.currency)}{Number(virtualCard?.balance || 0).toFixed(2)}</span>
                            <span className="font-medium text-[14px]" style={{ color: glass.textDim }}> {virtualCard?.currency || 'USD'}</span>
                          </p>
                        </div>
                        <div className="flex items-center justify-center" style={{ width: 48, height: 48, borderRadius: 24, background: 'linear-gradient(135deg,#FF7A00,#FF6B00)' }}>
                          <Wallet2 size={22} color="#FFFFFF" />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* SCROLLABLE SECTION: details + billing + NFC */}
                  <div style={{ height: 'calc(100vh - 63vw - 248px - env(safe-area-inset-top))', overflowY: 'auto' }} className="pb-24">

                    {/* Card details panel */}
                    {showCardDetails && (
                      <div className="oz-glass mb-4" style={{ borderRadius: 24, padding: 16 }}>
                        <div className="flex justify-between items-center mb-4">
                          <p className="font-bold italic uppercase text-[12px] tracking-[1px] text-white">Detay Kat</p>
                          <button onClick={() => setShowCardDetails(false)}><EyeOff size={18} color={glass.textDimmer} /></button>
                        </div>
                        {secretDetailsLoading ? (
                          <div className="flex flex-col gap-1 animate-pulse">
                            <div className="h-[52px] rounded-[12px]" style={{ background: glass.bgStrong }} />
                            <div className="flex gap-1">
                              <div className="h-[52px] rounded-[12px] flex-1" style={{ background: glass.bgStrong }} />
                              <div className="h-[52px] rounded-[12px] flex-1" style={{ background: glass.bgStrong }} />
                            </div>
                            <div className="h-[52px] rounded-[12px]" style={{ background: glass.bgStrong }} />
                          </div>
                        ) : secretDetailsFailed ? (
                          <div className="flex flex-col items-center gap-3 py-4">
                            <p className="font-medium text-[13px] text-center" style={{ color: glass.textDim }}>Echèk chajman detay kat</p>
                            <button onClick={fetchSecretDetails} className="px-4 py-2 rounded-[12px] font-bold uppercase text-[10px] tracking-[1px] text-white active:scale-95 transition-all" style={{ background: 'linear-gradient(135deg,#FF7A00,#FF6B00)' }}>Eseye Ankò</button>
                          </div>
                        ) : virtualCard?.secureEmbedUrl ? (
                          <div className="rounded-[12px] overflow-hidden" style={{ background: '#FFFFFF', filter: 'invert(1)' }}>
                            <iframe src={virtualCard.secureEmbedUrl} width="100%" height={220} frameBorder={0} style={{ border: 'none', background: 'transparent', display: 'block' }} title="Detay kat sekirize" />
                          </div>
                        ) : (
                          <div className="flex flex-col gap-1">
                            <div className="rounded-[12px] p-3" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}` }}>
                              <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDimmer, display: 'block', marginBottom: 3 }}>Nimewo Konplè</span>
                              {virtualCard?.cardNumber ? (
                                <div className="flex items-center justify-between gap-2">
                                  <p className="font-bold text-[13px] text-white tracking-[1px]">{virtualCard.cardNumber}</p>
                                  <button onClick={() => copyToClipboard(virtualCard.cardNumber)} className="flex-shrink-0"><Copy size={13} color={glass.textDimmer} /></button>
                                </div>
                              ) : virtualCard?.cardNumberUrl ? (
                                <div className="rounded-[8px]" style={{ background: '#FFFFFF', padding: '5px 8px', filter: 'invert(1)' }}>
                                  <iframe src={virtualCard.cardNumberUrl} width="100%" height={26} frameBorder={0} scrolling="no" style={{ border: 'none', background: 'transparent', display: 'block' }} title="Nimewo kat" />
                                </div>
                              ) : (
                                <p className="font-bold text-[13px] text-white">————</p>
                              )}
                            </div>
                            <div className="flex gap-1">
                              <div className="rounded-[12px] p-3 flex-1" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}` }}>
                                <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDimmer, display: 'block', marginBottom: 3 }}>CVV</span>
                                {virtualCard?.cvv ? (
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="font-bold text-[20px] text-white">{virtualCard.cvv}</p>
                                    <button onClick={() => copyToClipboard(virtualCard.cvv)} className="flex-shrink-0"><Copy size={13} color={glass.textDimmer} /></button>
                                  </div>
                                ) : virtualCard?.cvvUrl ? (
                                  <div className="rounded-[8px]" style={{ background: '#FFFFFF', padding: '5px 8px', filter: 'invert(1)' }}>
                                    <iframe src={virtualCard.cvvUrl} width="100%" height={26} frameBorder={0} scrolling="no" style={{ border: 'none', background: 'transparent', display: 'block' }} title="CVV" />
                                  </div>
                                ) : (
                                  <p className="font-bold text-[20px] text-white">———</p>
                                )}
                              </div>
                              <div className="rounded-[12px] p-3 flex-1" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}` }}>
                                <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDimmer, display: 'block', marginBottom: 3 }}>Ekspire</span>
                                <p className="font-bold text-[13px] text-white">{virtualCard?.expiryDate || '——/——'}</p>
                              </div>
                            </div>
                            <div className="rounded-[12px] p-3" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}` }}>
                              <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDimmer, display: 'block', marginBottom: 3 }}>Nom sou Kat</span>
                              <div className="flex items-center justify-between gap-2">
                                <p className="font-bold text-[13px] truncate text-white">{virtualCard?.cardName || '————'}</p>
                                <button onClick={() => { navigator.clipboard.writeText(virtualCard?.cardName || ''); alert('Nom kopye!'); }} className="flex-shrink-0"><Copy size={13} color={glass.textDimmer} /></button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Billing address card */}
                    <div className="oz-glass mb-4" style={{ borderRadius: 24, padding: 16 }}>
                      <div className="flex items-center gap-2 mb-4">
                        <div className="flex items-center justify-center rounded-[12px]" style={{ width: 36, height: 36, background: 'linear-gradient(135deg,#FF7A00,#FF6B00)' }}>
                          <Landmark size={14} color="#FFFFFF" />
                        </div>
                        <p className="font-bold italic uppercase text-[12px] tracking-[1px] text-white">Billing Address</p>
                      </div>
                      {([
                        { label: 'Street',  value: CARD_BILLING.street },
                        { label: 'City',    value: CARD_BILLING.city },
                        { label: 'State',   value: CARD_BILLING.state },
                        { label: 'ZIP',     value: CARD_BILLING.zip },
                        { label: 'Country', value: CARD_BILLING.country },
                      ] as const).map(({ label, value }, i, arr) => (
                        <div key={label} className="flex items-center justify-between" style={{ paddingTop: 10, paddingBottom: 10, borderBottom: i < arr.length - 1 ? `1px solid ${glass.borderSubtle}` : 'none' }}>
                          <div>
                            <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDimmer, display: 'block', marginBottom: 2 }}>{label}</span>
                            <p className="font-bold text-[13px] text-white">{value}</p>
                          </div>
                          <button onClick={() => copyToClipboard(value)} className="flex items-center justify-center rounded-[12px] active:scale-90 transition-all" style={{ width: 32, height: 32, background: glass.inputBg }}>
                            <Copy size={13} color={glass.textDimmer} />
                          </button>
                        </div>
                      ))}
                      <div className="rounded-[12px] p-2 mt-2" style={{ background: 'rgba(239,68,68,.1)', border: '1px solid rgba(239,68,68,.25)' }}>
                        <p className="font-bold text-[10px] leading-[15px]" style={{ color: '#EF4444' }}>
                          ⚠️ Itilize SÈLMAN adrès sa a lè yon sit mande billing address ou. Si ou mete yon lòt adrès, tranzaksyon ou ka rejte.
                        </p>
                      </div>
                    </div>

                    {/* NFC badge */}
                    <div className="oz-glass flex items-center gap-3 mb-4" style={{ borderRadius: 24, padding: 16, borderColor: 'rgba(255,122,0,.2)' }}>
                      <div className="flex items-center justify-center rounded-[12px] flex-shrink-0" style={{ width: 38, height: 38, background: 'linear-gradient(135deg,#FF7A00,#FF6B00)' }}>
                        <Smartphone size={18} color="#FFFFFF" />
                      </div>
                      <div className="flex-1">
                        <p className="font-bold text-[13px] text-white">Google Pay & Apple Pay</p>
                        <p className="font-medium text-[11px] mt-[2px]" style={{ color: glass.textDim }}>Kat ou a sipòte NFC contactless</p>
                      </div>
                      <span style={{ background: 'rgba(255,122,0,.15)', border: '1px solid rgba(255,122,0,.35)', borderRadius: 20, padding: '3px 9px', fontWeight: 700, fontSize: 9, letterSpacing: '.1em', color: '#FF7A00', textTransform: 'uppercase' }}>AKTIF</span>
                    </div>

                  </div>
                </div>

                {/* ── DESKTOP LAYOUT ── */}
                <div className="hidden lg:block oz-fadeUp">
                  <div className="max-w-[1400px] mx-auto px-8 py-10">
                    <p className="font-black italic uppercase text-[24px] tracking-[1.5px] mb-6" style={{ color: colors.textPrimary }}>Kat Vityèl</p>
                    <div className="flex gap-10 items-start">
                      {/* Left: card + actions */}
                      <div className="flex flex-col gap-5 flex-shrink-0" style={{ width: '420px' }}>
                        {/* Pil kat: kat aktif la devan, lòt(y) kat parèt an pati dèyè li — tap/swipe pou chanje */}
                        <CardStackView
                          cards={myCards}
                          activeIndex={selectedCardIndex}
                          onSelectIndex={(i) => { setSelectedCardIndex(i); setShowCardDetails(false); }}
                          peek={14}
                          radius={0}
                          showCardDetails={showCardDetails}
                        />
                        {CARD_PROVIDER_OPTIONS.some((opt) => !myCards.some((c: any) => c.provider === opt.key)) && (
                          <button
                            onClick={() => setShowAddCardFlow(true)}
                            className="flex items-center justify-center gap-[6px] mx-auto active:scale-95 transition-all"
                            style={{ padding: '7px 14px', borderRadius: 999, background: glass.inputBg, border: `1px solid ${glass.border}` }}
                          >
                            <PlusCircle size={13} color={glass.textDim} />
                            <span className="font-bold text-[10px] uppercase tracking-[1px]" style={{ color: glass.textDim }}>Ajoute yon lòt kat</span>
                          </button>
                        )}
                        {/* Action buttons */}
                        <div className="flex gap-3">
                          {[
                            { key: 'info',     label: 'WÈ INFO',  isActive: showCardDetails },
                            { key: 'recharge', label: 'RECHARGE', isActive: false },
                            { key: 'freeze',   label: 'BLOKE',    isActive: virtualCard?.status === 'FROZEN' },
                          ].map((btn) => (
                            <button key={btn.key} onClick={async () => {
                              if (btn.key === 'recharge') { setShowRechargeModal(true); return; }
                              if (btn.key === 'info') { if (showCardDetails) { setShowCardDetails(false); return; } fetchSecretDetails(); return; }
                              if (btn.key === 'freeze') {
                                try {
                                  const token = localStorage.getItem('token');
                                  const currentBackendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || backendUrl;
                                  const endpoint = virtualCard?.status === 'FROZEN' ? 'unfreeze' : 'freeze';
                                  const res = await fetch(`${currentBackendUrl}/v1/cards/${endpoint}`, { method: 'POST', headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ cardId: virtualCard?.cardId }) });
                                  const data = await res.json();
                                  if (res.ok) { updateVirtualCard((prev: any) => ({ ...prev, status: endpoint === 'freeze' ? 'FROZEN' : 'ACTIVE' })); alert(endpoint === 'freeze' ? 'Kat bloke!' : 'Kat debloke!'); }
                                  else { alert(data.message || 'Erè'); }
                                } catch { alert('Erè koneksyon'); }
                              }
                            }} className="flex flex-col items-center gap-[6px] flex-1">
                              <div className="w-14 h-14 rounded-2xl flex items-center justify-center transition-all"
                                style={btn.isActive
                                  ? { background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', border: '1.5px solid #FF7A00' }
                                  : { background: glass.bg, border: `1.5px solid ${glass.border}`, backdropFilter: 'blur(12px)' }}>
                                {btn.key === 'info' && secretDetailsLoading ? <span className="w-5 h-5 border-2 border-t-transparent rounded-full animate-spin" style={{ borderColor: '#FF7A00', borderTopColor: 'transparent' }} />
                                : btn.key === 'info' && showCardDetails ? <EyeOff size={22} color="#FFFFFF" />
                                : btn.key === 'info' ? <Eye size={22} color="#FF7A00" />
                                : btn.key === 'recharge' ? <Zap size={22} color={btn.isActive ? '#FFFFFF' : '#FF7A00'} />
                                : btn.key === 'freeze' && btn.isActive ? <Unlock size={22} color="#FFFFFF" />
                                : <Lock size={22} color="#FF7A00" />}
                              </div>
                              <p className="font-bold text-[8px] uppercase tracking-[1px] text-white">{btn.label}</p>
                            </button>
                          ))}
                        </div>
                      </div>
                      {/* Right: balance + details + billing + NFC */}
                      <div className="flex-1 flex flex-col gap-4 min-w-0">
                        {/* Balance */}
                        <div className="flex items-center justify-between rounded-[24px] px-6 py-4" style={{ background: 'rgba(255,122,0,.1)', border: '1px solid rgba(255,122,0,.25)', backdropFilter: 'blur(16px)' }}>
                          <div>
                            <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: '#FF7A00', display: 'block', marginBottom: 4 }}>Balans Kat</span>
                            <p>
                              <span className="font-bold text-[28px] text-white">{getCurrencySymbol(virtualCard?.currency)}{Number(virtualCard?.balance || 0).toFixed(2)}</span>
                              <span className="font-medium text-[14px]" style={{ color: glass.textDim }}> {virtualCard?.currency || 'USD'}</span>
                            </p>
                          </div>
                          <div className="flex items-center justify-center" style={{ width: 48, height: 48, borderRadius: 24, background: 'linear-gradient(135deg,#FF7A00,#FF6B00)' }}>
                            <Wallet2 size={22} color="#FFFFFF" />
                          </div>
                        </div>
                        {/* Details panel */}
                        {showCardDetails && (
                          <div className="oz-glass" style={{ borderRadius: 24, padding: 16 }}>
                            <div className="flex justify-between items-center mb-4">
                              <p className="font-bold italic uppercase text-[12px] tracking-[1px] text-white">Detay Kat</p>
                              <button onClick={() => setShowCardDetails(false)}><EyeOff size={18} color={glass.textDimmer} /></button>
                            </div>
                            {secretDetailsLoading ? (
                              <div className="flex flex-col gap-1 animate-pulse">
                                <div className="h-[52px] rounded-[12px]" style={{ background: glass.bgStrong }} />
                                <div className="flex gap-1"><div className="h-[52px] rounded-[12px] flex-1" style={{ background: glass.bgStrong }} /><div className="h-[52px] rounded-[12px] flex-1" style={{ background: glass.bgStrong }} /></div>
                                <div className="h-[52px] rounded-[12px]" style={{ background: glass.bgStrong }} />
                              </div>
                            ) : secretDetailsFailed ? (
                              <div className="flex flex-col items-center gap-3 py-4">
                                <p className="font-medium text-[13px] text-center" style={{ color: glass.textDim }}>Echèk chajman detay kat</p>
                                <button onClick={fetchSecretDetails} className="px-4 py-2 rounded-[12px] font-bold uppercase text-[10px] tracking-[1px] text-white active:scale-95 transition-all" style={{ background: 'linear-gradient(135deg,#FF7A00,#FF6B00)' }}>Eseye Ankò</button>
                              </div>
                            ) : virtualCard?.secureEmbedUrl ? (
                              <div className="rounded-[12px] overflow-hidden" style={{ background: '#FFFFFF', filter: 'invert(1)' }}>
                                <iframe src={virtualCard.secureEmbedUrl} width="100%" height={220} frameBorder={0} style={{ border: 'none', background: 'transparent', display: 'block' }} title="Detay kat sekirize" />
                              </div>
                            ) : (
                              <div className="flex flex-col gap-1">
                                <div className="rounded-[12px] p-3" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}` }}>
                                  <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDimmer, display: 'block', marginBottom: 3 }}>Nimewo Konplè</span>
                                  {virtualCard?.cardNumber ? (
                                    <div className="flex items-center justify-between gap-2">
                                      <p className="font-bold text-[13px] text-white tracking-[1px]">{virtualCard.cardNumber}</p>
                                      <button onClick={() => copyToClipboard(virtualCard.cardNumber)} className="flex-shrink-0"><Copy size={13} color={glass.textDimmer} /></button>
                                    </div>
                                  ) : virtualCard?.cardNumberUrl ? (
                                    <div className="rounded-[8px]" style={{ background: '#FFFFFF', padding: '5px 8px', filter: 'invert(1)' }}>
                                      <iframe src={virtualCard.cardNumberUrl} width="100%" height={26} frameBorder={0} scrolling="no" style={{ border: 'none', background: 'transparent', display: 'block' }} title="Nimewo kat" />
                                    </div>
                                  ) : (
                                    <p className="font-bold text-[13px] text-white">————</p>
                                  )}
                                </div>
                                <div className="flex gap-1">
                                  <div className="rounded-[12px] p-3 flex-1" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}` }}>
                                    <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDimmer, display: 'block', marginBottom: 3 }}>CVV</span>
                                    {virtualCard?.cvv ? (
                                      <div className="flex items-center justify-between gap-2">
                                        <p className="font-bold text-[20px] text-white">{virtualCard.cvv}</p>
                                        <button onClick={() => copyToClipboard(virtualCard.cvv)} className="flex-shrink-0"><Copy size={13} color={glass.textDimmer} /></button>
                                      </div>
                                    ) : virtualCard?.cvvUrl ? (
                                      <div className="rounded-[8px]" style={{ background: '#FFFFFF', padding: '5px 8px', filter: 'invert(1)' }}>
                                        <iframe src={virtualCard.cvvUrl} width="100%" height={26} frameBorder={0} scrolling="no" style={{ border: 'none', background: 'transparent', display: 'block' }} title="CVV" />
                                      </div>
                                    ) : (
                                      <p className="font-bold text-[20px] text-white">———</p>
                                    )}
                                  </div>
                                  <div className="rounded-[12px] p-3 flex-1" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}` }}>
                                    <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDimmer, display: 'block', marginBottom: 3 }}>Ekspire</span>
                                    <p className="font-bold text-[13px] text-white">{virtualCard?.expiryDate || '——/——'}</p>
                                  </div>
                                </div>
                                <div className="rounded-[12px] p-3" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}` }}>
                                  <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDimmer, display: 'block', marginBottom: 3 }}>Nom sou Kat</span>
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="font-bold text-[13px] truncate text-white">{virtualCard?.cardName || '————'}</p>
                                    <button onClick={() => { navigator.clipboard.writeText(virtualCard?.cardName || ''); alert('Nom kopye!'); }} className="flex-shrink-0"><Copy size={13} color={glass.textDimmer} /></button>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                        {/* Billing address */}
                        <div className="oz-glass" style={{ borderRadius: 24, padding: 16 }}>
                          <div className="flex items-center gap-2 mb-4">
                            <div className="flex items-center justify-center rounded-[12px]" style={{ width: 36, height: 36, background: 'linear-gradient(135deg,#FF7A00,#FF6B00)' }}>
                              <Landmark size={14} color="#FFFFFF" />
                            </div>
                            <p className="font-bold italic uppercase text-[12px] tracking-[1px] text-white">Billing Address</p>
                          </div>
                          {([
                            { label: 'Street',  value: CARD_BILLING.street },
                            { label: 'City',    value: CARD_BILLING.city },
                            { label: 'State',   value: CARD_BILLING.state },
                            { label: 'ZIP',     value: CARD_BILLING.zip },
                            { label: 'Country', value: CARD_BILLING.country },
                          ] as const).map(({ label, value }, i, arr) => (
                            <div key={label} className="flex items-center justify-between" style={{ paddingTop: 10, paddingBottom: 10, borderBottom: i < arr.length - 1 ? `1px solid ${glass.borderSubtle}` : 'none' }}>
                              <div>
                                <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDimmer, display: 'block', marginBottom: 2 }}>{label}</span>
                                <p className="font-bold text-[13px] text-white">{value}</p>
                              </div>
                              <button onClick={() => copyToClipboard(value)} className="flex items-center justify-center rounded-[12px] active:scale-90 transition-all" style={{ width: 32, height: 32, background: glass.inputBg }}>
                                <Copy size={13} color={glass.textDimmer} />
                              </button>
                            </div>
                          ))}
                          <div className="rounded-[12px] p-2 mt-2" style={{ background: 'rgba(239,68,68,.1)', border: '1px solid rgba(239,68,68,.25)' }}>
                            <p className="font-bold text-[10px] leading-[15px]" style={{ color: '#EF4444' }}>
                              ⚠️ Itilize SÈLMAN adrès sa a lè yon sit mande billing address ou. Si ou mete yon lòt adrès, tranzaksyon ou ka rejte.
                            </p>
                          </div>
                        </div>
                        {/* NFC badge */}
                        <div className="oz-glass flex items-center gap-3" style={{ borderRadius: 24, padding: 16, borderColor: 'rgba(255,122,0,.2)' }}>
                          <div className="flex items-center justify-center rounded-[12px] flex-shrink-0" style={{ width: 38, height: 38, background: 'linear-gradient(135deg,#FF7A00,#FF6B00)' }}>
                            <Smartphone size={18} color="#FFFFFF" />
                          </div>
                          <div className="flex-1">
                            <p className="font-bold text-[13px] text-white">Google Pay & Apple Pay</p>
                            <p className="font-medium text-[11px] mt-[2px]" style={{ color: glass.textDim }}>Kat ou a sipòte NFC contactless</p>
                          </div>
                          <span style={{ background: 'rgba(255,122,0,.15)', border: '1px solid rgba(255,122,0,.35)', borderRadius: 20, padding: '3px 9px', fontWeight: 700, fontSize: 9, letterSpacing: '.1em', color: '#FF7A00', textTransform: 'uppercase' }}>AKTIF</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* RECHARGE MODAL */}
                {showRechargeModal && (
                  <div className="fixed inset-0 z-50 flex items-end justify-center" style={{ background: 'rgba(0,0,0,0.6)' }}>
                    <div className="w-full max-h-[90vh] overflow-y-auto oz-slideUp" style={{ background: glass.sheetBgStrong, borderTop: `1px solid ${glass.border}`, backdropFilter: 'blur(28px)', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingLeft: 22, paddingRight: 22, paddingTop: 14, paddingBottom: 48 }}>
                      {/* Handle */}
                      <div className="mx-auto mb-5" style={{ width: 40, height: 4, background: glass.bg, borderRadius: 2 }} />
                      {/* Header */}
                      <div className="flex justify-between items-center mb-4">
                        <p className="font-bold italic uppercase text-[18px] tracking-[1px] text-white">Recharge Kat</p>
                        <button onClick={() => { setShowRechargeModal(false); setRechargeAmount(''); }}><X size={20} color={glass.textDim} /></button>
                      </div>
                      <div className="flex items-center justify-between gap-2 mb-4">
                        <p className="font-medium text-[11px]" style={{ color: glass.textDim }}>Kijan pou recharge kat ou?</p>
                        <VideoGuideBadge phrase="Kijan pou recharge kat ou?" />
                      </div>
                      {/* Balance */}
                      <p className="font-medium text-[13px] mb-4" style={{ color: glass.textDim }}>
                        Balans aktyèl:{' '}
                        <span className="font-bold" style={{ color: '#FF7A00' }}>{getCurrencySymbol(virtualCard?.currency)}{Number(virtualCard?.balance || 0).toFixed(2)} {virtualCard?.currency || 'USD'}</span>
                      </p>
                      {/* Input label — kat EUR itilize HTG kòm sous konvèsyon (pa yon montan EUR sib), wè BSICardsMastercardEuroService.fundCard */}
                      <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDim, display: 'block', marginBottom: 6 }}>{virtualCard?.currency === 'EUR' ? 'Montan (HTG)' : 'Montan (USD)'}</span>
                      <div className="flex items-center rounded-2xl mb-2" style={{ background: glass.inputBg, border: `1px solid ${glass.border}`, padding: '12px 16px' }}>
                        {virtualCard?.currency !== 'EUR' && <span className="font-bold text-[20px] mr-[6px]" style={{ color: '#FF7A00' }}>$</span>}
                        <input
                          type="number"
                          min="1"
                          value={rechargeAmount}
                          onChange={(e) => { const val = e.target.value; if (Number(val) < 0) return; setRechargeAmount(val); }}
                          className="flex-1 outline-none font-bold text-[22px]"
                          style={{ background: 'transparent', color: colors.textPrimary }}
                          placeholder="0.00"
                          autoFocus
                        />
                        <span className="font-medium text-[14px]" style={{ color: glass.textDimmer }}>{virtualCard?.currency === 'EUR' ? 'HTG' : 'USD'}</span>
                      </div>
                      {/* Fee box — kat EUR pa gen frè (jis konvèsyon HTG→EUR, wè
                          BSICardsMastercardEuroService.fundCard), kontrèman ak StroWallet */}
                      {rechargeAmount && Number(rechargeAmount) > 0 && virtualCard?.currency === 'EUR' ? (() => {
                        const totalHtg = Number(rechargeAmount);
                        const amountEur = Math.round((totalHtg / eurExchangeRate) * 100) / 100;
                        return (
                          <div className="rounded-2xl mb-4 flex flex-col" style={{ background: 'rgba(255,122,0,.08)', border: '1px solid rgba(255,122,0,.2)', padding: 14, gap: 5 }}>
                            <div className="flex justify-between items-center">
                              <p className="font-bold text-[12px] text-white">Total HTG debite</p>
                              <p className="font-bold text-[16px] text-white">{totalHtg.toLocaleString()} HTG</p>
                            </div>
                            <div className="flex justify-between items-center">
                              <p className="font-medium text-[11px]" style={{ color: glass.textDim }}>≈ ap ajoute sou kat ou</p>
                              <p className="font-bold text-[12px]" style={{ color: '#FF7A00' }}>€{amountEur.toFixed(2)}</p>
                            </div>
                          </div>
                        );
                      })() : rechargeAmount && Number(rechargeAmount) > 0 && (() => {
                        const amt = Number(rechargeAmount);
                        const serviceFee = 1.90 + amt * 0.019;
                        const ozamapayFee = Math.round(amt * 0.02 * 100) / 100;
                        const totalUsd = amt + serviceFee + ozamapayFee;
                        const totalHtg = Math.ceil(totalUsd * exchangeRate);
                        return (
                          <div className="rounded-2xl mb-4 flex flex-col" style={{ background: 'rgba(255,122,0,.08)', border: '1px solid rgba(255,122,0,.2)', padding: 14, gap: 5 }}>
                            <div className="flex justify-between items-center">
                              <p className="font-medium text-[11px]" style={{ color: glass.textDim }}>Montan recharge</p>
                              <p className="font-bold text-[12px] text-white">${amt.toFixed(2)} USD</p>
                            </div>
                            <div className="flex justify-between items-center">
                              <p className="font-medium text-[11px]" style={{ color: glass.textDim }}>Frè Sèvis: $1.90 + 1.9%</p>
                              <p className="font-bold text-[12px]" style={{ color: '#FF7A00' }}>+${serviceFee.toFixed(2)} USD</p>
                            </div>
                            <div className="flex justify-between items-center">
                              <p className="font-medium text-[11px]" style={{ color: glass.textDim }}>Frè OZAMAPAY: 2%</p>
                              <p className="font-bold text-[12px]" style={{ color: '#FF7A00' }}>+${ozamapayFee.toFixed(2)} USD</p>
                            </div>
                            <div style={{ height: 1, background: glass.borderSubtle, margin: '2px 0' }} />
                            <div className="flex justify-between items-center">
                              <p className="font-bold text-[12px] text-white">Total USD</p>
                              <p className="font-bold text-[12px] text-white">${totalUsd.toFixed(2)} USD</p>
                            </div>
                            <div className="flex justify-between items-center">
                              <p className="font-bold text-[12px] text-white">Total HTG</p>
                              <p className="font-bold text-[16px] text-white">{totalHtg.toLocaleString()} HTG</p>
                            </div>
                          </div>
                        );
                      })()}
                      {/* Quick amount chips */}
                      <div className="flex gap-2 mb-5">
                        {['5', '10', '20'].map(amt => (
                          <button
                            key={amt}
                            onClick={() => setRechargeAmount(amt)}
                            className="flex-1 py-2 rounded-2xl font-bold text-[13px] transition-all active:scale-95"
                            style={{
                              background: rechargeAmount === amt ? 'rgba(255,122,0,.15)' : glass.bg,
                              border: `1.5px solid ${rechargeAmount === amt ? 'rgba(255,122,0,.5)' : glass.border}`,
                              color: rechargeAmount === amt ? '#FF7A00' : glass.textDim,
                            }}
                          >
                            ${amt}
                          </button>
                        ))}
                      </div>
                      {/* Submit button */}
                      <button
                        disabled={rechargeLoading || !rechargeAmount || Number(rechargeAmount) < 1}
                        onClick={async () => {
                          setRechargeLoading(true);
                          try {
                            const token = localStorage.getItem('token');
                            const currentBackendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || backendUrl;
                            const res = await fetch(`${currentBackendUrl}/v1/cards/recharge`, {
                              method: 'POST',
                              headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                              body: JSON.stringify({ amount_usd: Number(rechargeAmount), cardId: virtualCard?.cardId })
                            });
                            const data = await res.json();
                            if (res.ok) { setShowRechargeModal(false); setRechargeAmount(''); fetchData(); }
                            else { alert(toErrorMsg(data.message, 'Erè recharge')); }
                          } catch { alert('Erè koneksyon'); }
                          finally { setRechargeLoading(false); }
                        }}
                        className="w-full rounded-2xl font-black italic uppercase text-[13px] text-white tracking-[2px] flex items-center justify-center gap-2 active:scale-95 transition-all disabled:opacity-30 oz-glowPulse"
                        style={{ background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', paddingTop: 18, paddingBottom: 18 }}
                      >
                        {rechargeLoading ? <><span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Ap trete...</> : 'RECHARGE KAT →'}
                      </button>
                    </div>
                  </div>
                )}

                {/* ADD ANOTHER CARD MODAL */}
                {showAddCardFlow && (() => {
                  const availableProviders = CARD_PROVIDER_OPTIONS.filter((opt) => !myCards.some((c) => c.provider === opt.key));
                  const activeProvider = availableProviders.some((o) => o.key === selectedCreateProvider) ? selectedCreateProvider : (availableProviders[0]?.key ?? selectedCreateProvider);
                  return (
                    <div className="fixed inset-0 z-50 flex items-end justify-center" style={{ background: 'rgba(0,0,0,0.6)' }}>
                      <div className="w-full max-h-[90vh] overflow-y-auto oz-slideUp" style={{ background: glass.sheetBgStrong, borderTop: `1px solid ${glass.border}`, backdropFilter: 'blur(28px)', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingLeft: 22, paddingRight: 22, paddingTop: 14, paddingBottom: 48 }}>
                        <div className="mx-auto mb-5" style={{ width: 40, height: 4, background: glass.bg, borderRadius: 2 }} />
                        <div className="flex justify-between items-center mb-4">
                          <p className="font-bold italic uppercase text-[18px] tracking-[1px] text-white">Ajoute Yon Lòt Kat</p>
                          <button onClick={() => setShowAddCardFlow(false)}><X size={20} color={glass.textDim} /></button>
                        </div>
                        <div className="flex gap-3 mb-4">
                          {availableProviders.map((opt) => (
                            <button
                              key={opt.key}
                              onClick={() => setSelectedCreateProvider(opt.key)}
                              className="flex-1 text-left active:scale-95 transition-all"
                              style={{
                                borderRadius: 20,
                                padding: 14,
                                background: activeProvider === opt.key ? 'rgba(255,122,0,.12)' : glass.inputBg,
                                border: `1.5px solid ${activeProvider === opt.key ? '#FF7A00' : glass.border}`,
                              }}
                            >
                              <p className="font-bold text-[12px] text-white mb-[2px]">{opt.label}</p>
                              <p className="font-medium text-[10px]" style={{ color: glass.textDim }}>{opt.sublabel}</p>
                            </button>
                          ))}
                        </div>
                        {activeProvider === 'STROWALLET_NFC' && (
                          <div className="flex justify-between items-center mb-2">
                            <p className="font-medium text-[11px]" style={{ color: '#FF7A00' }}>
                              {!pricing.renaissancePricingEnabled
                                ? 'Kreye kat VISA ou GRATIS — OZAMAPAY peye frè kreye a pou ou!'
                                : pricing.isFounderFreeCard
                                  ? `Kat VISA ou GRATIS — kado OZAMAPAY pou ou kòm manm fondatè, ak $${pricing.cardInitialBalanceUsd} ladan l!`
                                  : `Kreye kat VISA ou pou ${cardCreateTotalHtg} HTG — ak $${pricing.cardInitialBalanceUsd} ladan l!`}
                            </p>
                            <span className="font-bold text-[10px] px-[10px] py-[3px] rounded-full shrink-0 ml-2" style={{ background: '#B8E832', color: '#000000' }}>
                              {!pricing.renaissancePricingEnabled || pricing.isFounderFreeCard ? 'GRATIS' : `${cardCreateTotalHtg} HTG`}
                            </span>
                          </div>
                        )}
                        {activeProvider === 'STROWALLET_NFC' && (
                          pricing.renaissancePricingEnabled && pricing.isFounderFreeCard ? (
                            <div className="rounded-2xl px-4 py-[12px] mb-4 text-center" style={{ background: glass.inputBg, border: `1px solid ${glass.border}` }}>
                              <span className="font-bold text-[14px]" style={{ color: colors.textPrimary }}>${pricing.cardInitialBalanceUsd} USD — kado manm fondatè</span>
                            </div>
                          ) : (
                            <>
                              <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 9, color: glass.textDim, display: 'block', marginBottom: 6 }}>
                                {pricing.renaissancePricingEnabled
                                  ? `Depo Total (Min. $${pricing.cardInitialBalanceUsd ?? 3} USD enkli nan ${pricing.cardCreationFeeHtg} HTG)`
                                  : 'Depo Inisyal (Min. $3 USD)'}
                              </span>
                              <div className="flex items-center w-full rounded-2xl px-4 py-[12px] mb-4" style={{ background: glass.inputBg, border: `1px solid ${glass.border}` }}>
                                <span className="font-bold text-[16px] mr-[6px]" style={{ color: glass.textDim }}>$</span>
                                <input
                                  type="number"
                                  min="3"
                                  value={cardCreateAmount}
                                  onChange={(e) => { const val = e.target.value; if (Number(val) < 0) return; setCardCreateAmount(val); }}
                                  className="flex-1 outline-none font-bold text-[18px]"
                                  style={{ background: 'transparent', color: colors.textPrimary }}
                                  placeholder="3"
                                />
                                <span className="font-medium text-[13px]" style={{ color: glass.textDim }}>USD</span>
                              </div>
                            </>
                          )
                        )}
                        <button
                          disabled={cardCreateLoading}
                          onClick={() => {
                            if (cardCreateLoading) return;
                            const amt = Number(cardCreateAmount);
                            if (activeProvider === 'STROWALLET_NFC') {
                              if (!amt || amt < 3) { alert('Montan minim se $3 USD'); return; }
                              setCardConfirmContext({ source: 'add', provider: 'STROWALLET_NFC', amountUsd: amt });
                              return;
                            }
                            executeCardCreation('BSICARDS_MASTERCARD_EUR', amt, 'add');
                          }}
                          className="w-full rounded-2xl font-black italic uppercase text-[13px] text-white tracking-[2px] py-4 flex items-center justify-center gap-2 active:scale-95 transition-all oz-glowPulse"
                          style={{ background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', opacity: cardCreateLoading ? 0.6 : 1 }}
                        >
                          {cardCreateLoading
                            ? <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            : <><Zap size={16} color="#FFFFFF" /> {
                                activeProvider === 'STROWALLET_NFC' && pricing.renaissancePricingEnabled && !pricing.isFounderFreeCard
                                  ? `KREYE KAT — ${cardCreateTotalHtg} HTG`
                                  : 'KREYE KAT GRATIS'
                              }</>
                          }
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </>
            )}

            {cardConfirmContext && (
              <CardCreationConfirmSheet
                pricing={pricing}
                amountUsd={cardConfirmContext.amountUsd}
                rateUsdHtg={exchangeRate}
                walletBalanceHtg={Number(user?.wallet?.balance || 0)}
                loading={cardCreateLoading}
                onConfirm={() => executeCardCreation(cardConfirmContext.provider, cardConfirmContext.amountUsd, cardConfirmContext.source)}
                onCancel={() => setCardConfirmContext(null)}
              />
            )}
          </div>
        )}

        {/* --- PROFILE SECTION --- */}
        {activeTab === 'profile' && (
          <div className="animate-in slide-in-from-bottom duration-700 pb-8" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
            {showKycForm ? (
              /* KYC FORM */
              <div className="animate-in zoom-in duration-300 lg:max-w-[700px] lg:mx-auto lg:py-10 lg:px-4">
                <div className="pb-4 mb-6">
                  <button onClick={() => setShowKycForm(false)} className="flex items-center gap-2 text-[#FF6B00] font-black italic uppercase text-[10px] tracking-widest mb-4">
                    <ChevronRight size={14} className="rotate-180" /> Anile / Tounen
                  </button>
                  <div className="flex items-center justify-between">
                    <h2 className="text-2xl font-black italic uppercase tracking-tighter">KYC Verification</h2>
                    <span className="text-[10px] font-black bg-orange-50 text-[#FF6B00] px-3 py-1 rounded-full border border-orange-100">Etap 1/2</span>
                  </div>
                  <p className="text-[9px] font-bold text-[var(--oz-text-sec)] uppercase tracking-widest mt-1">Mete enfòmasyon reyèl pou deboke limit lan</p>
                  <div className="flex items-center justify-between gap-2 mt-4">
                    <p className="font-medium text-[11px] text-[var(--oz-text-sec)]">Kijan pou verifye idantite ou?</p>
                    <VideoGuideBadge phrase="Kijan pou verifye idantite ou?" />
                  </div>
                </div>
                {/* 28/11/2026 — Sumsub = parcours KYC unique (aligné sur le mobile).
                    Lien demandé à l'affichage via useEffect(showKycForm), ouvert
                    en nouvel onglet. L'ancien formulaire maison ci-dessous est
                    CONSERVÉ mais INACCESSIBLE (false &&) — ne pas supprimer. */}
                <div className="space-y-4">
                  {renderSumsubKyc()}
                </div>
                {false && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[9px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Premye Non</label>
                      <input type="text" className="w-full p-4 bg-[var(--oz-surface)] border border-[var(--oz-border)] focus:border-[#FF6B00] rounded-2xl font-bold outline-none text-[var(--oz-text)] text-xs transition-colors" placeholder="Eg: Ralph" value={kycData.firstName} onChange={(e) => setKycData({ ...kycData, firstName: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[9px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Siyati</label>
                      <input type="text" className="w-full p-4 bg-[var(--oz-surface)] border border-[var(--oz-border)] focus:border-[#FF6B00] rounded-2xl font-bold outline-none text-[var(--oz-text)] text-xs transition-colors" placeholder="Eg: Greffin" value={kycData.lastName} onChange={(e) => setKycData({ ...kycData, lastName: e.target.value })} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[9px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Dat Nesans</label>
                      <input type="date" className="w-full p-4 bg-[var(--oz-surface)] border border-[var(--oz-border)] focus:border-[#FF6B00] rounded-2xl font-bold outline-none text-[var(--oz-text)] text-xs transition-colors" value={kycData.dateOfBirth} onChange={(e) => setKycData({ ...kycData, dateOfBirth: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[9px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Telefòn</label>
                      <input type="tel" className="w-full p-4 bg-[var(--oz-surface)] border border-[var(--oz-border)] focus:border-[#FF6B00] rounded-2xl font-bold outline-none text-[var(--oz-text)] text-xs transition-colors" placeholder="50933333333" value={kycData.phoneNumber} onChange={(e) => setKycData({ ...kycData, phoneNumber: e.target.value })} />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[9px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Adrès</label>
                    <input type="text" className="w-full p-4 bg-[var(--oz-surface)] border border-[var(--oz-border)] focus:border-[#FF6B00] rounded-2xl font-bold outline-none text-[var(--oz-text)] text-xs transition-colors" placeholder="45, Rue Faubert" value={kycData.line1} onChange={(e) => setKycData({ ...kycData, line1: e.target.value })} />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <label className="text-[8px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Vil</label>
                      <input type="text" className="w-full p-3 bg-[var(--oz-surface)] border border-[var(--oz-border)] focus:border-[#FF6B00] rounded-2xl font-bold outline-none text-[var(--oz-text)] text-xs transition-colors" placeholder="Pétion-Ville" value={kycData.city} onChange={(e) => setKycData({ ...kycData, city: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Depatman</label>
                      <input type="text" className="w-full p-3 bg-[var(--oz-surface)] border border-[var(--oz-border)] focus:border-[#FF6B00] rounded-2xl font-bold outline-none text-[var(--oz-text)] text-xs transition-colors" placeholder="Ouest" value={kycData.state} onChange={(e) => setKycData({ ...kycData, state: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[8px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Zip</label>
                      <input type="text" className="w-full p-3 bg-[var(--oz-surface)] border border-[var(--oz-border)] focus:border-[#FF6B00] rounded-2xl font-bold outline-none text-[var(--oz-text)] text-xs transition-colors" placeholder="6110" value={kycData.zipCode} onChange={(e) => setKycData({ ...kycData, zipCode: e.target.value })} />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[9px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Kalite Dokiman</label>
                    <select value={kycData.idType} onChange={(e) => setKycData({ ...kycData, idType: e.target.value })} className="w-full p-4 bg-[var(--oz-surface)] border border-[var(--oz-border)] focus:border-[#FF6B00] rounded-2xl font-black uppercase italic text-xs outline-none text-[var(--oz-text)] transition-colors">
                      <option value="NATIONAL_ID">CIN (Kat Elektoral)</option>
                      <option value="PASSPORT">Paspò (Passport)</option>
                      <option value="DRIVERS_LICENSE">Lisans Kondwi</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[9px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Nimewo Dokiman</label>
                    <input type="text" className="w-full p-4 bg-[var(--oz-surface)] border border-[var(--oz-border)] focus:border-[#FF6B00] rounded-2xl font-bold outline-none text-[var(--oz-text)] text-xs transition-colors" placeholder="01-01-99-1990-00-00000" value={kycData.idNumber} onChange={(e) => setKycData({ ...kycData, idNumber: e.target.value })} />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[9px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Foto Pyès Idantite</label>
                      <button type="button" onClick={() => idCardInputRef.current?.click()} className="w-full p-5 rounded-2xl border-2 border-dashed border-[#FF6B00]/30 bg-orange-50/50 flex flex-col items-center gap-2 hover:bg-orange-50 transition-all">
                        <FileText size={22} className="text-[#FF6B00]" />
                        <span className="text-[8px] font-black uppercase italic text-[var(--oz-text-sec)] text-center">{idCardFile?.name ?? 'Chwazi foto pyès'}</span>
                      </button>
                      <input type="file" accept="image/jpeg,image/jpg,image/png,image/webp" ref={idCardInputRef} hidden onChange={(e) => setIdCardFile(e.target.files?.[0] || null)} />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[9px] font-black uppercase text-[var(--oz-text-sec)] ml-1 tracking-widest">Selfie / Portrait</label>
                      <button type="button" onClick={() => userPhotoInputRef.current?.click()} className="w-full p-5 rounded-2xl border-2 border-dashed border-[#FF6B00]/30 bg-orange-50/50 flex flex-col items-center gap-2 hover:bg-orange-50 transition-all">
                        <Camera size={22} className="text-[#FF6B00]" />
                        <span className="text-[8px] font-black uppercase italic text-[var(--oz-text-sec)] text-center">{userPhotoFile?.name ?? 'Chwazi selfie'}</span>
                      </button>
                      <input type="file" accept="image/jpeg,image/jpg,image/png,image/webp" ref={userPhotoInputRef} hidden onChange={(e) => setUserPhotoFile(e.target.files?.[0] || null)} />
                    </div>
                  </div>
                  <p className="text-[8px] font-bold uppercase tracking-wider text-[var(--oz-text-sec)] ml-1">
                    Aksepte: JPEG, PNG, WEBP sèlman (pa PDF, pa HEIC). Tay maksimòm: 10 MB
                  </p>
                  <div className="p-4 bg-orange-50 rounded-2xl border border-orange-100 flex gap-3">
                    <Info size={18} className="text-[#FF6B00] shrink-0 mt-0.5" />
                    <p className="text-[9px] font-bold text-orange-800 uppercase leading-relaxed">
                      {pricing.renaissancePricingEnabled
                        ? <>Verifikasyon KYC se <span className="text-[var(--oz-text)] font-black">100% GRATIS</span>.</>
                        : <>Sistèm lan ap debite <span className="text-[var(--oz-text)] font-black">~3,375 HTG</span> otomatikman pou frè verifikasyon.</>}
                    </p>
                  </div>
                  <button onClick={handleKycSubmit} disabled={kycLoading} className="w-full bg-[#FF6B00] text-white py-5 rounded-2xl font-black uppercase italic tracking-widest shadow-lg text-xs transition-all active:scale-95 hover:bg-[#e66000] flex items-center justify-center gap-2 disabled:opacity-50">
                    {kycLoading
                      ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      : (pricing.renaissancePricingEnabled ? 'Soumèt GRATIS' : 'Peye ~3,375 HTG & Soumèt')}
                  </button>
                </div>
                )}
              </div>
            ) : (
              /* PROFILE VIEW */
              <div className="lg:max-w-[700px] lg:mx-auto">
                {/* ── HERO CARD — fixed orange gradient, matches the balance card ── */}
                <div className="rounded-2xl p-4 mt-4 mb-4" style={{ background: 'linear-gradient(135deg, #FF7A00, #FF6B00)' }}>
                  <div className="flex items-center gap-4">
                    <div className="relative flex-shrink-0">
                      {profilePhoto ? (
                        <img src={profilePhoto} alt="Profile" className="w-[72px] h-[72px] rounded-full object-cover" />
                      ) : (
                        <div className="w-[72px] h-[72px] rounded-full flex items-center justify-center" style={{ backgroundColor: colors.accent }}>
                          <span className="text-white font-black" style={{ fontSize: 26, letterSpacing: 1 }}>{displayName.substring(0, 1).toUpperCase()}</span>
                        </div>
                      )}
                      <button
                        onClick={() => profilePhotoInputRef.current?.click()}
                        disabled={profilePhotoUploading}
                        className="absolute flex items-center justify-center rounded-full transition disabled:opacity-60"
                        style={{ width: 26, height: 26, bottom: -2, right: -2, backgroundColor: colors.accent, border: '2px solid #FF6B00' }}
                      >
                        {profilePhotoUploading
                          ? <div className="w-[10px] h-[10px] border-2 border-white border-t-transparent rounded-full animate-spin" />
                          : <Camera size={11} className="text-white" />
                        }
                      </button>
                      <input ref={profilePhotoInputRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) handleProfilePhotoUpload(f); }} />
                    </div>
                    <div className="flex-1 min-w-0">
                      {isEditingProfile ? (
                        <div className="space-y-2">
                          {phoneOtpChallenge ? (
                            <>
                              <p className="text-[10px] leading-snug" style={{ color: 'rgba(255,255,255,.75)' }}>
                                Nou voye yon kòd 6 chif nan email ou pou konfime nouvo telefòn ou.
                              </p>
                              <input type="text" inputMode="numeric" maxLength={6} value={phoneOtpCode}
                                onChange={e => setPhoneOtpCode(e.target.value.replace(/\D/g, ''))}
                                placeholder="Kòd 6 chif"
                                className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs font-bold text-center tracking-[6px] placeholder:text-white/30 placeholder:tracking-normal outline-none focus:border-[#FF7A00] transition" />
                              <div className="flex gap-2 pt-1">
                                <button onClick={handleConfirmPhoneOtp} disabled={phoneOtpLoading}
                                  className="flex-1 py-1.5 rounded-xl text-white text-[10px] font-black uppercase tracking-wider transition disabled:opacity-50"
                                  style={{ backgroundColor: colors.accent }}>
                                  {phoneOtpLoading ? '...' : 'Konfime'}
                                </button>
                                <button onClick={handleCancelPhoneOtp}
                                  className="flex-1 py-1.5 rounded-xl bg-white/10 text-white/70 text-[10px] font-black uppercase tracking-wider transition">
                                  Anile
                                </button>
                              </div>
                            </>
                          ) : (
                            <>
                              <input type="text" value={editName} onChange={e => setEditName(e.target.value)} placeholder="Non"
                                className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs font-bold placeholder:text-white/30 outline-none focus:border-[#FF7A00] transition" />
                              <input type="tel" value={editPhone} onChange={e => setEditPhone(e.target.value)} placeholder="Telefòn"
                                className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs font-bold placeholder:text-white/30 outline-none focus:border-[#FF7A00] transition" />
                              <div className="flex gap-2 pt-1">
                                <button onClick={handleEditProfile} disabled={editProfileLoading}
                                  className="flex-1 py-1.5 rounded-xl text-white text-[10px] font-black uppercase tracking-wider transition disabled:opacity-50"
                                  style={{ backgroundColor: colors.accent }}>
                                  {editProfileLoading ? '...' : 'Sove'}
                                </button>
                                <button onClick={() => { setIsEditingProfile(false); handleCancelPhoneOtp(); }}
                                  className="flex-1 py-1.5 rounded-xl bg-white/10 text-white/70 text-[10px] font-black uppercase tracking-wider transition">
                                  Anile
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <h3 className="text-white font-black italic uppercase leading-tight" style={{ fontSize: 17, letterSpacing: 0.5 }}>{displayName}</h3>
                            <button
                              onClick={() => { setEditName(user?.name || ''); setEditPhone(user?.phone || ''); setIsEditingProfile(true); }}
                              className="w-5 h-5 rounded-md bg-white/10 flex items-center justify-center text-white/50 hover:bg-white/20 hover:text-[#FF7A00] transition flex-shrink-0"
                            >
                              <Pencil size={10} />
                            </button>
                          </div>
                          {user?.email && <p className="text-[11px] mt-[3px] truncate" style={{ color: 'rgba(255,255,255,.85)' }}>{user.email}</p>}
                          <div className="flex flex-row gap-1.5 mt-1.5 flex-wrap">
                            {user?.kyc?.status === 'APPROVED' ? (
                              <span className="text-[8px] font-black uppercase px-2 py-0.5 rounded-full" style={{ backgroundColor: 'rgba(34,197,94,0.32)', border: '1px solid rgba(34,197,94,0.3)', color: '#4ade80', letterSpacing: 0.5 }}>✓ Verifye</span>
                            ) : user?.kyc?.status === 'PENDING' ? (
                              <span className="text-[8px] font-black uppercase px-2 py-0.5 rounded-full" style={{ backgroundColor: 'rgba(249,115,22,0.32)', border: '1px solid rgba(249,115,22,0.3)', color: '#fb923c', letterSpacing: 0.5 }}>⏳ Annatant</span>
                            ) : (
                              <span className="text-[8px] font-black uppercase px-2 py-0.5 rounded-full" style={{ backgroundColor: 'rgba(255,255,255,.2)', border: '1px solid rgba(255,255,255,.35)', color: '#FFFFFF', letterSpacing: 0.5 }}>Pa Verifye</span>
                            )}
                            {(user?.role === 'AGENT' || user?.role === 'SUPER_ADMIN' || user?.agent?.status === 'ACTIVE' || user?.agent?.status === 'APPROVED') && (
                              <span className="text-[8px] font-black uppercase px-2 py-0.5 rounded-full" style={{ backgroundColor: 'rgba(255,255,255,.9)', border: 'none', color: colors.accent, letterSpacing: 0.5 }}>⚡ Ajan</span>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* ── STATS ROW ── */}
                <div className="flex gap-3 mb-4">
                  <div className="flex-1 rounded-2xl border p-3 text-center" style={{ backgroundColor: colors.surface, borderColor: colors.border }}>
                    <p className="font-black italic uppercase text-[8px] mb-1" style={{ color: colors.textSecondary, letterSpacing: 1 }}>Balans</p>
                    <p className="font-black text-[13px]" style={{ color: colors.accent, letterSpacing: 0.5 }}>{(user?.wallet?.balance || 0).toLocaleString('fr-HT')}</p>
                    <p className="text-[8px] mt-0.5" style={{ color: colors.textSecondary }}>HTG</p>
                  </div>
                  <div className="flex-1 rounded-2xl border p-3 text-center flex flex-col items-center" style={{ backgroundColor: colors.surface, borderColor: colors.border }}>
                    <p className="font-black italic uppercase text-[8px] mb-1" style={{ color: colors.textSecondary, letterSpacing: 1 }}>KYC</p>
                    <BadgeCheck size={22} color={user?.kyc?.status === 'APPROVED' ? colors.success : user?.kyc?.status === 'PENDING' ? '#f97316' : colors.border} />
                    <p className="font-black uppercase text-[8px] mt-0.5" style={{ letterSpacing: 0.5, color: user?.kyc?.status === 'APPROVED' ? colors.success : user?.kyc?.status === 'PENDING' ? '#f97316' : colors.textSecondary }}>
                      {user?.kyc?.status === 'APPROVED' ? 'OK' : user?.kyc?.status === 'PENDING' ? 'Pandan' : 'Non'}
                    </p>
                  </div>
                  <div className="flex-1 rounded-2xl border p-3 text-center flex flex-col items-center" style={{ backgroundColor: colors.surface, borderColor: colors.border }}>
                    <p className="font-black italic uppercase text-[8px] mb-1" style={{ color: colors.textSecondary, letterSpacing: 1 }}>Wòl</p>
                    {(user?.role === 'AGENT' || user?.role === 'SUPER_ADMIN' || user?.agent?.status === 'ACTIVE' || user?.agent?.status === 'APPROVED')
                      ? <Briefcase size={22} color={colors.accent} />
                      : <User size={22} color={colors.textSecondary} />
                    }
                    <p className="font-black uppercase text-[8px] mt-0.5 truncate" style={{ letterSpacing: 0.5, color: colors.textSecondary }}>{user?.role ?? 'USER'}</p>
                  </div>
                </div>

                {/* ── MENU CARD ── */}
                <div className="rounded-2xl border overflow-hidden mb-4" style={{ backgroundColor: colors.surface, borderColor: colors.border }}>

                  {/* Row 1 — Security & PIN */}
                  <button onClick={() => setShowSecurityCard(s => !s)}
                    className="w-full flex items-center gap-3 px-4 py-4 border-b active:opacity-70 transition-all"
                    style={{ borderColor: colors.border }}>
                    <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: accentMuted, border: `1px solid ${colors.accent}33` }}>
                      <Shield size={18} color={colors.accent} />
                    </div>
                    <div className="flex-1 text-left">
                      <p className="font-black italic uppercase text-[12px]" style={{ color: colors.textPrimary, letterSpacing: 0.5 }}>Sekirite &amp; PIN</p>
                      <p className="text-[10px]" style={{ color: colors.textSecondary }}>Chanje PIN ou</p>
                    </div>
                    {showSecurityCard ? <ChevronDown size={16} color={colors.textSecondary} /> : <ChevronRight size={16} color={colors.textSecondary} />}
                  </button>
                  {showSecurityCard && (
                    <div className="px-4 py-3 border-b" style={{ borderColor: colors.border }}>
                      <div className="flex items-center justify-between mb-3">
                        <p className="font-black italic uppercase text-[11px]" style={{ color: colors.textPrimary, letterSpacing: 1 }}>KÒD PIN Sekirite</p>
                        <span className="text-[8px] font-black uppercase px-2 py-0.5 rounded-full" style={{
                          backgroundColor: user?.transactionPin ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
                          color: user?.transactionPin ? colors.success : colors.error,
                          letterSpacing: 0.5,
                        }}>{user?.transactionPin ? 'PIN Aktif' : 'San PIN'}</span>
                      </div>
                      <div className="flex items-center rounded-lg border mb-3" style={{ backgroundColor: colors.background, borderColor: colors.border }}>
                        <input
                          type={profilePinVisible ? 'text' : 'password'}
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="••••"
                          value={profilePinValue}
                          onChange={e => setProfilePinValue(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          className="flex-1 bg-transparent outline-none font-black"
                          style={{ paddingLeft: 16, paddingRight: 8, paddingTop: 12, paddingBottom: 12, color: colors.textPrimary, fontSize: 18, letterSpacing: 6 }}
                        />
                        <button onClick={() => setProfilePinVisible(v => !v)} className="transition-opacity" style={{ paddingLeft: 8, paddingRight: 12, paddingTop: 12, paddingBottom: 12 }}>
                          {profilePinVisible ? <EyeOff size={18} color={colors.textSecondary} /> : <Eye size={18} color={colors.textSecondary} />}
                        </button>
                      </div>
                      <button onClick={handleSavePin} disabled={profilePinLoading}
                        className="w-full rounded-lg font-black uppercase disabled:opacity-50 transition-all active:scale-[0.98]"
                        style={{ backgroundColor: colors.accent, paddingTop: 12, paddingBottom: 12, color: '#FFFFFF', fontSize: 10, letterSpacing: 1.5 }}>
                        {profilePinLoading
                          ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin mx-auto" />
                          : (user?.transactionPin ? 'Mete PIN lan Ajou' : 'Kreye PIN Sekirite Mwen')}
                      </button>
                    </div>
                  )}

                  {/* Row 2 — KYC */}
                  <button onClick={() => { if (user?.kyc?.status !== 'APPROVED') setShowKycForm(true); }}
                    className="w-full flex items-center gap-3 px-4 py-4 border-b active:opacity-70 transition-all"
                    style={{ borderColor: colors.border }}>
                    <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={
                      user?.kyc?.status === 'APPROVED'
                        ? { backgroundColor: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.2)' }
                        : { backgroundColor: accentMuted, border: `1px solid ${colors.accent}33` }
                    }>
                      <BadgeCheck size={18} color={user?.kyc?.status === 'APPROVED' ? colors.success : '#f97316'} />
                    </div>
                    <div className="flex-1 text-left">
                      <p className="font-black italic uppercase text-[12px]" style={{ color: colors.textPrimary, letterSpacing: 0.5 }}>Verifikasyon KYC</p>
                      <p className="text-[10px]" style={{ color: colors.textSecondary }}>
                        {user?.kyc?.status === 'APPROVED' ? 'Verifye — Aksè Konplè' : user?.kyc?.status === 'PENDING' ? 'Anba revizyon...' : user?.kyc?.status === 'REJECTED' ? 'Refize — Reprann verifikasyon' : 'Pa Verifye'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {user?.kyc?.status === 'APPROVED' ? (
                        <span className="text-[8px] font-black uppercase px-1.5 py-0.5 rounded-full" style={{ backgroundColor: 'rgba(34,197,94,0.15)', color: colors.success }}>✓ Fèt</span>
                      ) : user?.kyc?.status === 'PENDING' ? (
                        <span className="text-[8px] font-black uppercase px-1.5 py-0.5 rounded-full" style={{ backgroundColor: 'rgba(249,115,22,0.15)', color: '#f97316' }}>Annatant</span>
                      ) : user?.kyc?.status === 'REJECTED' ? (
                        <span className="text-[8px] font-black uppercase px-1.5 py-0.5 rounded-full" style={{ backgroundColor: 'rgba(239,68,68,0.15)', color: '#ef4444' }}>Refize</span>
                      ) : (
                        <span className="text-[8px] font-black uppercase px-1.5 py-0.5 rounded-full" style={{ backgroundColor: colors.background, color: colors.textSecondary }}>
                          {pricing.renaissancePricingEnabled ? 'GRATIS' : '~3,375 HTG'}
                        </span>
                      )}
                      {user?.kyc?.status !== 'APPROVED' && <ChevronRight size={16} color={colors.textSecondary} />}
                    </div>
                  </button>

                  {/* Row 3 — Agent */}
                  {(user?.role === 'AGENT' || user?.role === 'SUPER_ADMIN' || user?.agent?.status === 'ACTIVE' || user?.agent?.status === 'APPROVED') ? (
                    <button onClick={() => { if (typeof window !== 'undefined') window.location.href = '/agent-dashboard'; }}
                      className="w-full flex items-center gap-3 px-4 py-4 border-b active:opacity-70 transition-all"
                      style={{ borderColor: colors.border }}>
                      <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: accentMuted, border: `1px solid ${colors.accent}33` }}>
                        <Briefcase size={18} color={colors.accent} />
                      </div>
                      <div className="flex-1 text-left">
                        <p className="font-black italic uppercase text-[12px]" style={{ color: colors.textPrimary, letterSpacing: 0.5 }}>Tablo Ajan</p>
                        <p className="text-[10px]" style={{ color: colors.textSecondary }}>Jere kont ajan w lan</p>
                      </div>
                      <ChevronRight size={16} color={colors.textSecondary} />
                    </button>
                  ) : user?.agent?.status === 'PENDING' ? (
                    <div className="flex items-center gap-3 px-4 py-4 border-b" style={{ borderColor: colors.border }}>
                      <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: 'rgba(234,179,8,0.1)', border: '1px solid rgba(234,179,8,0.2)' }}>
                        <Briefcase size={18} color="#eab308" />
                      </div>
                      <div className="flex-1">
                        <p className="font-black italic uppercase text-[12px]" style={{ color: colors.textPrimary, letterSpacing: 0.5 }}>Aplikasyon Ajan</p>
                        <p className="text-[10px]" style={{ color: '#f97316' }}>⏳ Demand ou an ap tann apwobasyon admin</p>
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={async () => {
                        if (user?.kyc?.status !== 'APPROVED') { showToast('Ou dwe gen KYC apwouve anvan ou ka vin yon Ajan.', 'error'); return; }
                        const token = localStorage.getItem('token');
                        try {
                          const res = await fetch(`${backendUrl}/agents/apply`, {
                            method: 'POST',
                            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                            body: JSON.stringify({ businessName: `${user?.name || 'Ozama'} Agent` }),
                          });
                          const data = await res.json();
                          if (res.ok) { showToast('Aplikasyon w lan soumèt! Admin ap revize l. 🚀', 'success'); fetchData(); }
                          else showToast(data.message || 'Erè pandan aplikasyon an.', 'error');
                        } catch { showToast('Erè rezo. Verifye koneksyon ou.', 'error'); }
                      }}
                      className="w-full flex items-center gap-3 px-4 py-4 border-b active:opacity-70 transition-all"
                      style={{ borderColor: colors.border }}>
                      <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: accentMuted, border: `1px solid ${colors.accent}33` }}>
                        <Briefcase size={18} color={colors.accent} />
                      </div>
                      <div className="flex-1 text-left">
                        <p className="font-black italic uppercase text-[12px]" style={{ color: colors.textPrimary, letterSpacing: 0.5 }}>Vin yon Ajan</p>
                        <p className="text-[10px]" style={{ color: colors.textSecondary }}>Aplike kounye a — Mande KYC Apwouve</p>
                      </div>
                      <ChevronRight size={16} color={colors.textSecondary} />
                    </button>
                  )}

                  {/* Row 3b — Business */}
                  {myBusinesses?.owned?.length ? (
                    <button onClick={() => { if (typeof window !== 'undefined') window.location.href = `/business/${myBusinesses.owned[0].id}`; }}
                      className="w-full flex items-center gap-3 px-4 py-4 border-b active:opacity-70 transition-all"
                      style={{ borderColor: colors.border }}>
                      <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: accentMuted, border: `1px solid ${colors.accent}33` }}>
                        <Briefcase size={18} color={colors.accent} />
                      </div>
                      <div className="flex-1 text-left">
                        <p className="font-black italic uppercase text-[12px]" style={{ color: colors.textPrimary, letterSpacing: 0.5 }}>
                          {myBusinesses.owned[0].status === 'APPROVED' ? 'Biznis Mwen' : myBusinesses.owned[0].status === 'PENDING' ? 'Aplikasyon Biznis' : 'Biznis Refize'}
                        </p>
                        <p className="text-[10px]" style={{ color: colors.textSecondary }}>
                          {myBusinesses.owned[0].status === 'APPROVED' ? 'Jere wallet, tranzaksyon ak manm' : myBusinesses.owned[0].status === 'PENDING' ? 'An atant apwobasyon admin' : 'Wè detay aplikasyon an'}
                        </p>
                      </div>
                      <ChevronRight size={16} color={colors.textSecondary} />
                    </button>
                  ) : (
                    <button onClick={() => { if (typeof window !== 'undefined') window.location.href = '/business/apply'; }}
                      className="w-full flex items-center gap-3 px-4 py-4 border-b active:opacity-70 transition-all"
                      style={{ borderColor: colors.border }}>
                      <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: accentMuted, border: `1px solid ${colors.accent}33` }}>
                        <Briefcase size={18} color={colors.accent} />
                      </div>
                      <div className="flex-1 text-left">
                        <p className="font-black italic uppercase text-[12px]" style={{ color: colors.textPrimary, letterSpacing: 0.5 }}>Vin yon Biznis</p>
                        <p className="text-[10px]" style={{ color: colors.textSecondary }}>Aplike kounye a — Mande KYC Apwouve</p>
                      </div>
                      <ChevronRight size={16} color={colors.textSecondary} />
                    </button>
                  )}

                  {/* Row 4 — Rates */}
                  <button onClick={() => setShowRates(r => !r)}
                    className="w-full flex items-center gap-3 px-4 py-4 border-b active:opacity-70 transition-all"
                    style={{ borderColor: colors.border }}>
                    <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: 'rgba(59,130,246,0.1)', border: '1px solid rgba(59,130,246,0.2)' }}>
                      <TrendingUp size={18} color="#3b82f6" />
                    </div>
                    <div className="flex-1 text-left">
                      <p className="font-black italic uppercase text-[12px]" style={{ color: colors.textPrimary, letterSpacing: 0.5 }}>Tarif &amp; Frè</p>
                      <p className="text-[10px]" style={{ color: colors.textSecondary }}>BRH, P2P, Topup, Retrè</p>
                    </div>
                    {showRates ? <ChevronDown size={16} color={colors.textSecondary} /> : <ChevronRight size={16} color={colors.textSecondary} />}
                  </button>
                  {showRates && (
                    <div className="px-4 pb-2 border-b" style={{ borderColor: colors.border }}>
                      {[
                        { label: 'Tarif BRH', value: `${exchangeRate} HTG`, green: true },
                        { label: 'Transfè P2P', value: '0%', green: true },
                        { label: 'Topup (Depo)', value: '6%', green: false },
                        { label: 'Retrè', value: '2%', green: false },
                      ].map(r => (
                        <div key={r.label} className="flex justify-between items-center py-1.5 border-b last:border-0" style={{ borderColor: colors.border }}>
                          <span className="font-black italic uppercase text-[10px]" style={{ color: colors.textSecondary, letterSpacing: 0.5 }}>{r.label}</span>
                          <span className="font-black text-[11px]" style={{ color: r.green ? colors.success : colors.textPrimary }}>{r.value}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Row 6 — Biometric (web placeholder) */}
                  <div className="flex items-center gap-3 px-4 py-4">
                    <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: colors.background, border: `1px solid ${colors.border}` }}>
                      <Shield size={18} color={colors.accent} />
                    </div>
                    <div className="flex-1">
                      <p className="font-black italic uppercase text-[12px]" style={{ color: colors.textPrimary, letterSpacing: 0.5 }}>Biometri</p>
                      <p className="text-[10px]" style={{ color: colors.textSecondary }}>Disponib sou aplikasyon mobil</p>
                    </div>
                  </div>

                </div>

                {/* ── SUPPORT CARD ── */}
                <button onClick={() => { window.location.href = '/support'; }}
                  className="w-full rounded-2xl border flex items-center gap-3 px-4 py-4 mb-4 active:opacity-70 transition-all"
                  style={{ backgroundColor: colors.surface, borderColor: colors.border }}>
                  <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: 'rgba(59,130,246,0.1)', border: '1px solid rgba(59,130,246,0.2)' }}>
                    <HelpCircle size={18} color="#3b82f6" />
                  </div>
                  <div className="flex-1 text-left">
                    <p className="font-black italic uppercase text-[12px]" style={{ color: colors.textPrimary, letterSpacing: 0.5 }}>Sipò &amp; Èd</p>
                    <p className="text-[10px]" style={{ color: colors.textSecondary }}>Kontakte nou</p>
                  </div>
                  <ChevronRight size={16} color={colors.textSecondary} />
                </button>

                {/* ── ORÈ TRAVAY ── */}
                <div className="rounded-2xl p-4 mb-4" style={{ background: colors.surface, border: `1px solid ${colors.border}` }}>
                  <p className="font-black italic uppercase text-[12px] mb-3" style={{ color: colors.textPrimary, letterSpacing: 0.5 }}>Orè Travay</p>
                  <div className="grid grid-cols-3 gap-2 mb-1 pb-2" style={{ borderBottom: `1px solid ${colors.border}` }}>
                    <span className="font-black uppercase text-[9px]" style={{ color: colors.textSecondary, letterSpacing: 0.5 }}>Jou</span>
                    <span className="font-black uppercase text-[9px]" style={{ color: colors.textSecondary, letterSpacing: 0.5 }}>Lè</span>
                    <span className="font-black uppercase text-[9px]" style={{ color: colors.textSecondary, letterSpacing: 0.5 }}>Sèvis</span>
                  </div>
                  {BUSINESS_HOURS_SCHEDULE.map((row) => (
                    <div key={row.jou} className="grid grid-cols-3 gap-2 py-2" style={{ borderBottom: `1px solid ${colors.border}` }}>
                      <span className="font-bold text-[11px]" style={{ color: colors.textPrimary }}>{row.jou}</span>
                      <span className="font-medium text-[11px]" style={{ color: colors.textSecondary }}>{row.le}</span>
                      <span className="flex items-center gap-1 text-[11px]" style={{ color: colors.textPrimary }}>
                        {row.icons.map((key) => {
                          const { Icon, color } = SCHEDULE_ICON_MAP[key];
                          return <Icon key={key} size={13} color={color} />;
                        })}
                        {row.sevis}
                      </span>
                    </div>
                  ))}
                  <p className="text-[10px] mt-3 leading-[15px]" style={{ color: colors.textSecondary }}>{AFTER_HOURS_NOTE}</p>
                </div>

                {/* ── LOGOUT ── */}
                <button onClick={signOut}
                  className="w-full rounded-xl active:opacity-70 transition-all"
                  style={{ backgroundColor: 'transparent', border: `1px solid ${colors.error}`, paddingTop: 12, paddingBottom: 12, paddingLeft: 20, paddingRight: 20 }}>
                  <span className="font-black italic uppercase text-[11px]" style={{ color: colors.error, letterSpacing: 1.5 }}>Dekonekte</span>
                </button>

              </div>
            )}
          </div>
        )}

      </div>

      {/* ── GIFT CARDS TAB ─────────────────────────────────────────────── */}
      {activeTab === 'giftcards' && (() => {
        const gcIsRange = (p: any) =>
          p.denominationType === 'RANGE' || (p.senderFaceValue == null && p.minSenderDenomination != null);

        const gcFixedAmounts = (p: any): number[] =>
          Array.isArray(p?.fixedSenderDenominations) ? p.fixedSenderDenominations : [];

        const gcStatusColor = (s: string) =>
          s === 'COMPLETED' ? '#22c55e' : (s === 'PROCESSING' || s === 'PENDING') ? '#FF7A00' : '#ef4444';

        const gcStatusLabel = (s: string) =>
          ({ COMPLETED: 'Konplete', PROCESSING: 'Ap trete', PENDING: 'Annatant', FAILED: 'Echwe' } as any)[s] ?? s;

        const gcOrderCard = (o: any) => (
          <div key={o.id} className="oz-glass rounded-3xl p-4 mb-3">
            <div className="flex justify-between items-center mb-1">
              <p className="font-black italic uppercase text-[12px] tracking-[0.03em] flex-1 mr-3 truncate text-white">{o.productName}</p>
              <span className="text-[9px] font-black uppercase rounded-full px-2 py-0.5"
                style={{ background: `${gcStatusColor(o.status)}22`, color: gcStatusColor(o.status) }}>
                {gcStatusLabel(o.status)}
              </span>
            </div>
            <p className="text-[11px] mb-1" style={{ color: glass.textDimmer }}>
              ${parseFloat(o.unitPrice).toFixed(2)} · {parseFloat(o.htgPaid).toFixed(2)} HTG
            </p>
            {o.redeemCode && (
              <div className="rounded-[10px] px-3 py-1.5 my-1.5 flex items-center justify-between" style={{ background: glass.bg, border: `1px solid ${glass.borderSubtle}` }}>
                <p className="font-black text-[#FF7A00] text-[14px] tracking-[0.1em]">{o.redeemCode}</p>
                <button onClick={() => copyToClipboard(o.redeemCode)} className="text-[#FF7A00] ml-2"><Copy size={14} /></button>
              </div>
            )}
            <p className="text-[10px] mt-1" style={{ color: glass.textDimmer }}>{formatTxDate(o.createdAt)}</p>
          </div>
        );

        const gcOrdersSuccess = gcOrders.filter((o: any) => o.status === 'COMPLETED');
        const gcOrdersOther = gcOrders.filter((o: any) => o.status !== 'COMPLETED');

        return (
          <div className="oz-fadeUp pb-2" style={{ paddingTop: 'env(safe-area-inset-top)' }}>

            {/* Page title */}
            <h1 className="font-black italic uppercase text-[24px] mt-6 mb-4" style={{ letterSpacing: 1.5, color: colors.textPrimary }}>
              Kado &amp; Kredi
            </h1>

            {/* Segmented control */}
            <div className="flex rounded-xl p-[3px] mb-4" style={{ background: glass.bg, border: `1px solid ${glass.border}` }}>
              <button
                onClick={() => setGcSection('gifts')}
                className="flex-1 py-[9px] rounded-[10px] font-black italic uppercase text-[11px] tracking-[0.04em] transition-all"
                style={gcSection === 'gifts'
                  ? { background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', color: '#fff' }
                  : { color: glass.textDimmer }}
              >
                Gift Cards
              </button>
              <button
                onClick={() => setGcSection('history')}
                className="flex-1 py-[9px] rounded-[10px] font-black italic uppercase text-[11px] tracking-[0.04em] transition-all"
                style={gcSection === 'history'
                  ? { background: 'linear-gradient(135deg,#FF7A00,#FF6B00)', color: '#fff' }
                  : { color: glass.textDimmer }}
              >
                Mes Gift Cards
              </button>
            </div>

            {/* ── GIFT CARDS sub-tab ── */}
            {gcSection === 'gifts' && (
              <>
                {/* Products section title */}
                <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginBottom: 10 }}>Pwodwi Disponib</span>

                {gcLoading ? (
                  <div className="flex justify-center py-8">
                    <div className="w-8 h-8 border-4 border-[#FF7A00] border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : gcUnavailable ? (
                  <div className="oz-glass rounded-2xl p-6 text-center mb-3">
                    <p className="font-bold text-[13px]" style={{ color: '#FF7A00' }}>Sèvis gift card tanporèman endisponib, n ap retabli l byento.</p>
                  </div>
                ) : gcProducts.length === 0 ? (
                  <div className="oz-glass rounded-2xl p-6 text-center mb-3">
                    <p className="italic text-[13px]" style={{ color: glass.textDimmer }}>Pa gen okenn pwodwi disponib kounye a.</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 mb-3">
                    {gcProducts.map((p: any) => (
                      <button
                        key={p.productId}
                        onClick={() => router.push(`/dashboard/gifts/${p.productId}`)}
                        className="oz-glass rounded-2xl p-3 flex flex-col items-center active:scale-[0.97] transition-all"
                      >
                        {p.logoUrls?.[0] ? (
                          <img src={p.logoUrls[0]} alt={p.brand?.brandName ?? p.productName} className="w-full h-14 object-contain rounded-md mb-2" />
                        ) : (
                          <div className="w-full h-14 rounded-md mb-2" style={{ background: glass.bgStrong }} />
                        )}
                        <p className="font-black italic uppercase text-[10px] tracking-[0.03em] text-center leading-tight mb-0.5 truncate w-full text-white">
                          {p.brand?.brandName ?? p.productName}
                        </p>
                        <p className="font-black text-[12px]" style={{ color: '#FF7A00' }}>
                          {gcIsRange(p) ? `$${p.minSenderDenomination}–$${p.maxSenderDenomination}` : `Depi $${gcFixedAmounts(p)[0] ?? '—'}`}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {/* ── MES GIFT CARDS sub-tab (istorik kòmand) ── */}
            {gcSection === 'history' && (
              <>
                <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginTop: 8, marginBottom: 10 }}>Reyisi</span>
                {gcOrdersSuccess.length === 0 ? (
                  <div className="oz-glass rounded-2xl p-6 text-center mb-3">
                    <p className="italic text-[13px]" style={{ color: glass.textDimmer }}>Pa gen okenn achte reyisi poko.</p>
                  </div>
                ) : (
                  gcOrdersSuccess.map(gcOrderCard)
                )}

                {gcOrdersOther.length > 0 && (
                  <>
                    <span style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.14em', fontSize: 10, color: glass.textDim, display: 'block', marginTop: 24, marginBottom: 10 }}>Annatant / Echwe</span>
                    {gcOrdersOther.map(gcOrderCard)}
                  </>
                )}
              </>
            )}

          </div>
        );
      })()}

      {/* ─── DESKTOP SIDEBAR ─── */}
      <aside className="hidden lg:flex fixed left-0 top-0 h-full w-64 z-40 flex-col" style={{ backgroundColor: colors.surface, borderRight: `1px solid ${colors.border}` }}>
        {/* Logo */}
        <div className="px-6 py-7" style={{ borderBottom: `1px solid ${colors.border}` }}>
          <Image
            src="/logo.png"
            alt="OZAMAPAY"
            width={120}
            height={40}
            className="h-10 w-auto object-contain"
            priority
          />
        </div>

        {/* Nav items */}
        <nav className="flex-1 py-6 px-3 flex flex-col gap-2 overflow-y-auto">
          {[
            { id: 'home',      icon: <Home size={20} />,         label: 'Home' },
            { id: 'finance',   icon: <Landmark size={20} />,     label: 'Finance' },
            { id: 'cards',     icon: <CreditCard size={20} />,   label: 'Cards' },
            { id: 'giftcards', icon: <ShoppingCart size={20} />, label: 'Gifts' },
            { id: 'profile',   icon: <User size={20} />,         label: 'Profile' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => { setActiveTab(item.id); setSelectedFinanceService(null); setShowKycForm(false); }}
              className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl text-sm font-bold transition-all ${
                activeTab === item.id
                  ? 'bg-[#FF7A00]/10 text-[#FF7A00]'
                  : 'hover:bg-[var(--oz-surface)]'
              }`}
              style={activeTab !== item.id ? { color: colors.textSecondary } : {}}
            >
              {item.icon}
              <span>{item.label}</span>
              {activeTab === item.id && (
                <div className="ml-auto w-1.5 h-1.5 rounded-full bg-[#FF7A00]" />
              )}
            </button>
          ))}
        </nav>

        {/* User footer */}
        <div className="px-4 py-5 flex items-center gap-3" style={{ borderTop: `1px solid ${colors.border}` }}>
          <div className="w-9 h-9 rounded-2xl bg-[#FF7A00]/10 flex items-center justify-center text-[#FF7A00] font-black text-sm shrink-0">
            {displayName.substring(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold truncate" style={{ color: colors.textPrimary }}>{displayName}</p>
            <p className="text-[var(--oz-text-sec)] text-[10px] truncate">{user?.email}</p>
          </div>
        </div>
      </aside>

      {/* BOTTOM NAVIGATION — floating pill */}
      <nav
        className="fixed z-50 lg:hidden flex items-center justify-around"
        style={{
          bottom: 'calc(14px + env(safe-area-inset-bottom))',
          left: 14, right: 14,
          height: 70,
          background: 'linear-gradient(135deg, rgba(255,122,0,.92), rgba(255,107,0,.92))',
          backdropFilter: 'blur(26px)',
          WebkitBackdropFilter: 'blur(26px)',
          borderRadius: 26,
          border: '1px solid rgba(255,255,255,.25)',
          boxShadow: '0 12px 40px rgba(255,107,0,.35)',
        }}
      >
        {[
          { id: 'home',      icon: <Home size={20} />,         label: 'HOME' },
          { id: 'finance',   icon: <Landmark size={20} />,     label: 'FINANCE' },
          { id: 'cards',     icon: <CreditCard size={20} />,   label: 'CARDS' },
          { id: 'giftcards', icon: <ShoppingCart size={20} />, label: 'GIFTS' },
          { id: 'profile',   icon: <User size={20} />,         label: 'PROFILE' },
        ].map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => { setActiveTab(item.id); setSelectedFinanceService(null); setShowKycForm(false); }}
              className="flex flex-col items-center justify-center transition-all active:scale-90"
              style={{ flex: 1, height: '100%', gap: 3 }}
            >
              {isActive ? (
                <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, background: 'rgba(255,255,255,.22)', borderRadius: 16, padding: '6px 14px' }}>
                  <span style={{ color: '#FFFFFF' }}>{item.icon}</span>
                  <span style={{ fontSize: 8, fontWeight: 700, letterSpacing: '.1em', color: '#FFFFFF', textTransform: 'uppercase' }}>{item.label}</span>
                </span>
              ) : (
                <>
                  <span style={{ color: 'rgba(255,255,255,.65)' }}>{item.icon}</span>
                  <span style={{ fontSize: 8, fontWeight: 700, letterSpacing: '.1em', color: 'rgba(255,255,255,.65)', textTransform: 'uppercase' }}>{item.label}</span>
                </>
              )}
            </button>
          );
        })}
      </nav>
      
      <input type="file" ref={fileInputRef} hidden onChange={(e) => setReceipt(e.target.files?.[0] || null)} />
      <input type="file" ref={financeFileInputRef} hidden onChange={(e) => setFinanceReceipt(e.target.files?.[0] || null)} />
    </main>
  );
}
