/**
 * Tests: AUTHOTP — konfirmasi email dengan KODE + animasi tombol
 * (keputusan owner 2026-12-08 22:35).
 *
 * Verifies (tanpa jaringan / tanpa kredensial):
 * 1. Klasifikasi error kode: kedaluwarsa (termasuk pesan gabungan
 *    provider "expired or is invalid") → pesan jujur + kirim ulang;
 *    kode salah murni → pesan salah; rate limit & server tak
 *    terjangkau diteruskan jujur.
 * 2. Normalisasi masukan kode (digit saja, maks 6) + konstanta
 *    (6 digit, berlaku 1 hari, cooldown 60 dtk).
 * 3. Kontrak sumber: verifyOtp type 'signup' di wrapper + AuthContext;
 *    panel kode di kedua panel (input one-time-code, kirim ulang
 *    kode, teks berlaku 1 hari); masuk email_not_confirmed diarahkan
 *    ke panel kode; alur reset kata sandi TETAP tautan (tidak diubah).
 * 4. Pin animasi tombol: transisi hanya transform/opacity/box-shadow,
 *    gradasi hover di-crossfade ::before, spinner berjangkar di kiri
 *    label (label tidak bergerak), kolom mode mengembang grid-rows,
 *    reduced-motion mencakup tombol; markup lama penyisip spinner
 *    sudah hilang dari kedua panel.
 *
 * Run: npx tsx src/test/authOtpConfirm.test.ts
 */
import { readFileSync } from 'node:fs';
import { id as idDict } from '../i18n/dictionaries';
import {
  OTP_CODE_LENGTH,
  OTP_RESEND_COOLDOWN_SECONDS,
  OTP_VALIDITY_LABEL,
  classifyAuthError,
  classifyOtpError,
  isCompleteOtp,
  normalizeOtpInput,
} from '../components/auth/authFormShared';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean): void {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`FAIL: ${name}`);
  }
}

/* i18n sisa permukaan publik (2026-12-12): teks auth kini lewat
   t('landing.authx_*'). Pin kabel-kunci: komponen memuat kunci itu
   DAN nilai id-nya di dictionaries.ts sama persis dengan literal
   lama — perlindungan label tidak dilemahkan, hanya pindah sumber. */
const idSections = idDict as unknown as Record<string, Record<string, string>>;
const idLanding = idSections.landing;
const wired = (src: string, fullKey: string, idValue: string): boolean => {
  const dot = fullKey.indexOf('.');
  return (
    src.includes(`t('${fullKey}')`) &&
    idSections[fullKey.slice(0, dot)]?.[fullKey.slice(dot + 1)] === idValue
  );
};

function main(): void {
  /* ---- 1. Klasifikasi error kode ---- */
  const expired = classifyOtpError({ code: 'otp_expired', message: 'Token has expired or is invalid', status: 403 });
  check('otp_expired → kelas kedaluwarsa', expired.kind === 'otp_expired');
  check('kedaluwarsa → aksi kirim ulang', expired.action === 'resend_confirmation');
  check(
    'kedaluwarsa → pesan jujur menyebut salah/kedaluwarsa + kirim ulang',
    expired.message.includes('kedaluwarsa') && expired.message.includes('kirim ulang')
  );
  check(
    'pesan gabungan provider → kedaluwarsa (bukan salah murni)',
    classifyOtpError('Token has expired or is invalid').kind === 'otp_expired'
  );
  const invalid = classifyOtpError({ message: 'Invalid token provided', status: 422 });
  check('token invalid murni → otp_invalid', invalid.kind === 'otp_invalid');
  check('kode salah → pesan menyebut salah + 6 digit', invalid.message.includes('salah') && invalid.message.includes('6 digit'));
  check('kode salah → tanpa aksi kirim ulang paksa', invalid.action === 'none');
  check(
    'rate limit saat verifikasi → rate_limited jujur',
    classifyOtpError({ message: 'Too many requests', status: 429 }).kind === 'rate_limited'
  );
  check(
    'fetch gagal saat verifikasi → server_unreachable',
    classifyOtpError({ message: 'Failed to fetch', name: 'TypeError' }).kind === 'server_unreachable'
  );
  check(
    'email_not_confirmed → pesan menyebut kode',
    classifyAuthError({ code: 'email_not_confirmed' }).message.includes('kode konfirmasi')
  );

  /* ---- 2. Normalisasi + konstanta kode ---- */
  check('panjang kode 6', OTP_CODE_LENGTH === 6);
  check('masa berlaku label 1 hari', OTP_VALIDITY_LABEL === '1 hari');
  check('cooldown kirim ulang 60 dtk', OTP_RESEND_COOLDOWN_SECONDS === 60);
  check('normalisasi membuang non-digit', normalizeOtpInput('48 29-13') === '482913');
  check('normalisasi memotong >6 digit', normalizeOtpInput('123456789') === '123456');
  check('normalisasi kosong aman', normalizeOtpInput('') === '' && normalizeOtpInput('abc') === '');
  check('kode lengkap terdeteksi', isCompleteOtp('482913') === true);
  check('kode pendek belum lengkap', isCompleteOtp('48291') === false);
  check('kode dengan spasi lengkap sesudah normalisasi', isCompleteOtp('482 913') === true);

  /* ---- 3. Kontrak sumber alur OTP ---- */
  const shared = readFileSync(new URL('../components/auth/authFormShared.ts', import.meta.url), 'utf8');
  const svc = readFileSync(new URL('../services/supabaseClient.ts', import.meta.url), 'utf8');
  const ctx = readFileSync(new URL('../auth/AuthContext.tsx', import.meta.url), 'utf8');
  const card = readFileSync(new URL('../components/auth/SlidingAuthCard.tsx', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../components/auth/SupabaseLoginPanel.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../components/auth/sliding-auth.css', import.meta.url), 'utf8');

  check(
    'wrapper verifyOtp type signup + klasifikasi OTP',
    svc.includes('auth.verifyOtp({') && svc.includes("type: 'signup'") && svc.includes('classifyOtpError')
  );
  check(
    'AuthContext verifySignupOtp + bootstrap sesi tetap ada',
    ctx.includes('verifySignupOtp') && ctx.includes('ensureWorkspaceBootstrap')
  );
  check(
    'panel kode di kartu: judul + berlaku 1 hari + input one-time-code',
    wired(card, 'landing.authx_otp_title', 'Masukkan kode konfirmasi') &&
      wired(card, 'landing.authx_otp_sent_b', ' sudah dibuat. Kami mengirim kode {count} digit ke email itu — masukkan kodenya untuk mengaktifkan akun. Kode berlaku {validity}.') &&
      card.includes(".replace('{count}', String(OTP_CODE_LENGTH))") &&
      card.includes(".replace('{validity}', t('landing.authx_otp_validity'))") &&
      idLanding.authx_otp_validity === OTP_VALIDITY_LABEL &&
      idLanding.autherr_otp_validity === OTP_VALIDITY_LABEL &&
      card.includes('autoComplete="one-time-code"') &&
      card.includes('normalizeOtpInput')
  );
  check(
    'panel kode di panel login: judul + berlaku 1 hari + input one-time-code',
    wired(panel, 'landing.authx_otp_title', 'Masukkan kode konfirmasi') &&
      wired(panel, 'landing.authx_otp_sent_b', ' sudah dibuat. Kami mengirim kode {count} digit ke email itu — masukkan kodenya untuk mengaktifkan akun. Kode berlaku {validity}.') &&
      panel.includes(".replace('{count}', String(OTP_CODE_LENGTH))") &&
      panel.includes(".replace('{validity}', t('landing.authx_otp_validity'))") &&
      idLanding.authx_otp_validity === OTP_VALIDITY_LABEL &&
      idLanding.autherr_otp_validity === OTP_VALIDITY_LABEL &&
      panel.includes('autoComplete="one-time-code"') &&
      panel.includes('normalizeOtpInput')
  );
  check(
    'kirim ulang kode + cooldown konstanta di kedua panel',
    wired(card, 'landing.authx_resend_code', 'Kirim ulang kode') &&
      wired(panel, 'landing.authx_resend_code', 'Kirim ulang kode') &&
      card.includes('OTP_RESEND_COOLDOWN_SECONDS') &&
      panel.includes('OTP_RESEND_COOLDOWN_SECONDS')
  );
  check(
    'verifikasi sukses → lanjut masuk (kartu: onSuccessLogin; panel: sesi user)',
    card.includes('verifySignupOtp(awaitingConfirmation, code)') &&
      card.includes('onSuccessLogin(), 1400') &&
      panel.includes('verifySignupOtp(awaitingConfirmation, code)')
  );
  check(
    'masuk email_not_confirmed → panel kode di kedua panel',
    card.includes("info.kind === 'email_not_confirmed'") &&
      card.includes('setAwaitingConfirmation(email.trim())') &&
      panel.includes("r.kind === 'email_not_confirmed'")
  );
  check(
    'kode belum lengkap → pesan inline 6 digit di kedua panel',
    wired(card, 'landing.authx_otp_enter', 'Masukkan {count} digit kode dari email Anda.') &&
      wired(panel, 'landing.authx_otp_enter', 'Masukkan {count} digit kode dari email Anda.') &&
      card.includes("t('landing.authx_otp_enter').replace('{count}', String(OTP_CODE_LENGTH))") &&
      panel.includes("t('landing.authx_otp_enter').replace('{count}', String(OTP_CODE_LENGTH))")
  );
  check(
    'tidak ada lagi janji tautan konfirmasi di kedua panel',
    !card.includes('tautan konfirmasi ke email itu') &&
      !panel.includes('tautan\n            konfirmasi ke email itu') &&
      !card.includes('Kirim ulang email konfirmasi') &&
      !panel.includes('Kirim ulang email konfirmasi')
  );
  check(
    'alur reset kata sandi tetap tautan (tidak diubah AUTHOTP)',
    svc.includes('resetPasswordForEmail') &&
      card.includes('requestPasswordReset') &&
      wired(
        card,
        'landing.authx_reset_notice',
        'Jika email terdaftar, tautan reset kata sandi sudah dikirim. Periksa kotak masuk Anda.'
      )
  );
  check(
    'klasifikasi OTP terpusat di authFormShared',
    shared.includes('export function classifyOtpError') &&
      shared.includes("otp_expired:") &&
      shared.includes("otp_invalid:")
  );

  /* ---- 4. Pin animasi tombol ---- */
  const authotpBlock = css.slice(css.indexOf('AUTHOTP 2026-12-08'));
  check('blok AUTHOTP ada di CSS', authotpBlock.length > 500);
  check(
    'transisi tombol hanya transform/box-shadow/opacity',
    authotpBlock.includes('transition: transform 0.18s ease, box-shadow 0.18s ease, opacity 0.18s ease')
  );
  check(
    'gradasi hover di-crossfade lewat ::before opacity',
    authotpBlock.includes('.primary-btn::before') && authotpBlock.includes('.primary-btn:hover::before { opacity: 1; }')
  );
  check(
    'spinner berjangkar absolut di kiri label (label diam)',
    authotpBlock.includes('.btn-label { position: relative; }') &&
      authotpBlock.includes('left: -23px') &&
      authotpBlock.includes('.primary-btn.is-busy .btn-spinner { opacity: 1;')
  );
  check(
    'tekan menggabungkan translateY + scale (tidak jatuh)',
    authotpBlock.includes('.primary-btn:active { transform: translateY(0) scale(0.985); }')
  );
  check(
    'kolom mode mengembang grid-rows',
    authotpBlock.includes('grid-template-rows: 0fr') && authotpBlock.includes('.sac2-collapse.is-open')
  );
  check(
    'reduced-motion mencakup tombol + collapse',
    authotpBlock.includes('@media (prefers-reduced-motion: reduce)') &&
      authotpBlock.includes('.sac2-card .primary-btn,')
  );
  check(
    'markup lama penyisip spinner hilang dari kartu',
    !card.includes('{busy ? spinner : null}') && card.includes('btn-label')
  );
  check(
    'markup lama pengganti label spinner hilang dari panel',
    !panel.includes("busy ? <Loader2 size={16} className=\"animate-spin\" /> :") &&
      panel.includes('busyContent(busy,')
  );
  check(
    'kolom mode memakai sac2-collapse di kartu',
    (card.match(/sac2-collapse/g) || []).length >= 4
  );
  check(
    'kolom mode memakai collapseStyle di panel',
    panel.includes('collapseStyle(mode === \'signup\')') && panel.includes('gridTemplateRows')
  );
  check(
    'input kode berstyle OTP di CSS',
    authotpBlock.includes('.sac2-otp-input') && authotpBlock.includes('letter-spacing: 0.45em')
  );

  console.log(`authOtpConfirm: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
