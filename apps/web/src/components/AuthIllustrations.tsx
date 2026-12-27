'use client';

export function AuthWaveBackground() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1200 320"
      preserveAspectRatio="none"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        width: '100%',
        height: '46%',
        pointerEvents: 'none',
        zIndex: 0,
      }}
    >
      <defs>
        <linearGradient id="spWaveBack" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#93c5fd" stopOpacity="0.35" />
          <stop offset="55%" stopColor="#bfdbfe" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#dbeafe" stopOpacity="0.15" />
        </linearGradient>
        <linearGradient id="spWaveFront" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.52" />
          <stop offset="45%" stopColor="#60a5fa" stopOpacity="0.3" />
          <stop offset="100%" stopColor="#93c5fd" stopOpacity="0.12" />
        </linearGradient>
      </defs>
      <path
        d="M0,185 C220,95 420,255 680,190 C920,130 1070,195 1200,150 L1200,320 L0,320 Z"
        fill="url(#spWaveBack)"
      />
      <path
        d="M0,225 C190,155 380,285 640,245 C890,205 1060,260 1200,225 L1200,320 L0,320 Z"
        fill="url(#spWaveFront)"
      />
    </svg>
  );
}

export function PaperPlaneAccent() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 180 90"
      style={{
        position: 'absolute',
        top: 62,
        left: '34%',
        width: 150,
        height: 76,
        pointerEvents: 'none',
        opacity: 0.72,
        zIndex: 0,
      }}
    >
      <path
        d="M 10 68 Q 52 84 82 52 Q 108 26 130 34"
        fill="none"
        stroke="#60a5fa"
        strokeWidth="2"
        strokeDasharray="5 5"
        strokeLinecap="round"
      />
      <g transform="translate(132, 18) rotate(-14)">
        <polygon points="0,16 32,6 10,24" fill="#93c5fd" />
        <polygon points="10,24 32,6 18,30" fill="#60a5fa" />
        <polygon points="10,24 18,30 13,26" fill="#2563eb" />
      </g>
    </svg>
  );
}

export function LoginHeroIllustration() {
  return (
    <svg
      viewBox="0 0 420 200"
      role="img"
      aria-label="Smartphone displaying Spendora financial growth chart, card, and coins"
      style={{ width: '100%', maxWidth: 400, height: 'auto', display: 'block' }}
    >
      <defs>
        <linearGradient id="spPhoneBody" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#0f172a" />
        </linearGradient>
        <linearGradient id="spPhoneScreen" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#dbeafe" />
        </linearGradient>
        <linearGradient id="spCardGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#60a5fa" />
          <stop offset="100%" stopColor="#1d4ed8" />
        </linearGradient>
        <linearGradient id="spCoinTop" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#bfdbfe" />
          <stop offset="100%" stopColor="#60a5fa" />
        </linearGradient>
      </defs>

      <ellipse cx="215" cy="182" rx="155" ry="12" fill="rgba(15, 55, 130, 0.14)" />

      {/* 3D Blue Coin Stacks */}
      <g>
        <ellipse cx="78" cy="172" rx="28" ry="9" fill="#2563eb" />
        <rect x="50" y="158" width="56" height="14" fill="#3b82f6" />
        <ellipse cx="78" cy="158" rx="28" ry="9" fill="url(#spCoinTop)" />

        <ellipse cx="78" cy="147" rx="28" ry="9" fill="#2563eb" />
        <rect x="50" y="133" width="56" height="14" fill="#3b82f6" />
        <ellipse cx="78" cy="133" rx="28" ry="9" fill="url(#spCoinTop)" />

        <ellipse cx="78" cy="122" rx="28" ry="9" fill="#1d4ed8" />
        <rect x="50" y="108" width="56" height="14" fill="#60a5fa" />
        <ellipse cx="78" cy="108" rx="28" ry="9" fill="#dbeafe" />

        <ellipse cx="132" cy="174" rx="24" ry="8" fill="#1d4ed8" />
        <rect x="108" y="162" width="48" height="12" fill="#3b82f6" />
        <ellipse cx="132" cy="162" rx="24" ry="8" fill="url(#spCoinTop)" />
        <ellipse cx="132" cy="152" rx="24" ry="8" fill="#1d4ed8" />
        <rect x="108" y="140" width="48" height="12" fill="#60a5fa" />
        <ellipse cx="132" cy="140" rx="24" ry="8" fill="#dbeafe" />
      </g>

      {/* Tilted Smartphone */}
      <g transform="translate(158, 16) rotate(-7)">
        <rect x="0" y="0" width="120" height="162" rx="20" fill="url(#spPhoneBody)" />
        <rect x="7" y="7" width="106" height="148" rx="14" fill="url(#spPhoneScreen)" />
        {/* Notch */}
        <rect x="40" y="11" width="40" height="5" rx="2.5" fill="#cbd5e1" />
        {/* Ascending Bar Chart */}
        <rect x="18" y="96" width="15" height="44" rx="5" fill="#93c5fd" />
        <rect x="39" y="74" width="15" height="66" rx="5" fill="#60a5fa" />
        <rect x="60" y="82" width="15" height="58" rx="5" fill="#3b82f6" />
        <rect x="81" y="54" width="15" height="86" rx="5" fill="#0b74ff" />
        {/* Growth Trend Arrow */}
        <path
          d="M 18 72 L 46 52 L 66 58 L 95 30"
          fill="none"
          stroke="#0b74ff"
          strokeWidth="5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <polygon points="99,25 85,28 94,38" fill="#0b74ff" />
      </g>

      {/* Floating Debit/Finance Card */}
      <g transform="translate(248, 92) rotate(5)">
        <rect x="0" y="0" width="118" height="72" rx="12" fill="url(#spCardGrad)" />
        <rect x="14" y="16" width="24" height="16" rx="4" fill="#dbeafe" opacity="0.92" />
        <rect x="14" y="44" width="60" height="7" rx="3.5" fill="rgba(255,255,255,0.65)" />
        <rect x="14" y="56" width="38" height="5" rx="2.5" fill="rgba(255,255,255,0.45)" />
        <circle cx="96" cy="54" r="9" fill="rgba(255,255,255,0.28)" />
      </g>
    </svg>
  );
}

export function RegisterHeroIllustration() {
  return (
    <svg
      viewBox="0 0 420 215"
      role="img"
      aria-label="Spendora 3D blue wallet with verified security shield and gold coins"
      style={{
        width: '100%',
        maxWidth: 410,
        height: 'auto',
        display: 'block',
        filter: 'drop-shadow(0 16px 24px rgba(15, 55, 130, 0.14))',
      }}
    >
      <defs>
        <linearGradient id="spWalletGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#60a5fa" />
          <stop offset="55%" stopColor="#2563eb" />
          <stop offset="100%" stopColor="#1e40af" />
        </linearGradient>
        <linearGradient id="spShieldGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#bfdbfe" />
          <stop offset="50%" stopColor="#60a5fa" />
          <stop offset="100%" stopColor="#2563eb" />
        </linearGradient>
        <radialGradient id="spCoinGold" cx="35%" cy="35%" r="65%">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="55%" stopColor="#fbbf24" />
          <stop offset="100%" stopColor="#d97706" />
        </radialGradient>
      </defs>

      <ellipse cx="205" cy="196" rx="145" ry="11" fill="rgba(15, 55, 130, 0.15)" />

      {/* Tilted Floating Gold Coins */}
      <g>
        <g transform="translate(54, 110) rotate(-18)">
          <ellipse cx="0" cy="0" rx="20" ry="17" fill="#d97706" />
          <ellipse cx="0" cy="-3" rx="20" ry="17" fill="url(#spCoinGold)" />
          <ellipse cx="0" cy="-3" rx="13" ry="11" fill="none" stroke="#fef3c7" strokeWidth="1.8" />
        </g>
        <g transform="translate(86, 174) rotate(12)">
          <ellipse cx="0" cy="0" rx="15" ry="8" fill="#b45309" />
          <ellipse cx="0" cy="-3" rx="15" ry="8" fill="url(#spCoinGold)" />
        </g>
        <g transform="translate(324, 48) rotate(20)">
          <ellipse cx="0" cy="0" rx="21" ry="18" fill="#d97706" />
          <ellipse cx="0" cy="-3" rx="21" ry="18" fill="url(#spCoinGold)" />
          <ellipse cx="0" cy="-3" rx="14" ry="12" fill="none" stroke="#fef3c7" strokeWidth="1.8" />
        </g>
      </g>

      {/* Blue Wallet + Protruding Cards */}
      <g transform="translate(96, 26) rotate(-7)">
        <rect x="26" y="0" width="92" height="52" rx="10" fill="#93c5fd" />
        <rect x="68" y="8" width="88" height="50" rx="10" fill="#dbeafe" />
        <rect x="0" y="26" width="184" height="124" rx="26" fill="url(#spWalletGrad)" />
        <rect x="12" y="38" width="160" height="100" rx="18" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="2" strokeDasharray="5 5" />
        <rect x="126" y="68" width="66" height="38" rx="14" fill="#1d4ed8" stroke="#bfdbfe" strokeWidth="2.5" />
        <circle cx="146" cy="87" r="7" fill="#eff6ff" />
      </g>

      {/* Verified Security Shield */}
      <g transform="translate(242, 76)">
        <path
          d="M 54 0 L 106 18 L 106 60 C 106 91 83 112 54 122 C 25 112 2 91 2 60 L 2 18 Z"
          fill="#ffffff"
          stroke="#dbeafe"
          strokeWidth="4"
        />
        <path
          d="M 54 11 L 95 25 L 95 58 C 95 83 76 100 54 109 C 32 100 13 83 13 58 L 13 25 Z"
          fill="url(#spShieldGrad)"
        />
        <path
          d="M 36 58 L 49 71 L 74 43"
          fill="none"
          stroke="#ffffff"
          strokeWidth="8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
