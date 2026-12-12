#!/usr/bin/env bash
# install.sh — pasang EZRAB staging di EC2 Ubuntu 24.04 (t3.small).
# Dijalankan OWNER lewat EC2 Instance Connect (SSH dari sandbox terblokir).
# Idempoten: aman dijalankan ulang; .env yang sudah ada tidak ditimpa.
#
# Pakai:  bash install.sh /path/ezrab-staging-<commit>.tar.gz
#    atau: bash install.sh https://<url-unduh-tarball>
set -euo pipefail

ART="${1:-}"
DEST="/opt/ezrab-staging"
HOST="54-169-167-130.sslip.io"

echo "== [1/6] Swap 2 GB (jaring pengaman RAM t3.small) =="
if [ ! -f /swapfile ]; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  echo "swap dibuat"
else
  echo "swap sudah ada, lewati"
fi

echo "== [2/6] Docker =="
if ! command -v docker >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y ca-certificates curl
  sudo install -m 0755 -d /etc/apt/keyrings
  sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  sudo chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update -y
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  sudo usermod -aG docker "$USER"
  echo "Docker terpasang. Bila perintah docker di bawah gagal izin, keluar-masuk lagi sesi Instance Connect lalu jalankan ulang skrip ini."
else
  echo "Docker sudah ada, lewati"
fi

echo "== [3/6] Artefak =="
sudo mkdir -p "$DEST"
sudo chown "$USER" "$DEST"
if [ -z "$ART" ]; then
  echo "Tanpa argumen artefak: memakai isi $DEST yang sudah ada (mode perbarui konfigurasi saja)."
elif [[ "$ART" == http* ]]; then
  curl -fL "$ART" -o /tmp/ezrab-staging.tar.gz
  tar -xzf /tmp/ezrab-staging.tar.gz -C "$DEST"
else
  tar -xzf "$ART" -C "$DEST"
fi
cd "$DEST"
[ -f app/server.mjs ] || { echo "GAGAL: artefak tidak berisi app/server.mjs — periksa tarball."; exit 1; }
echo "commit artefak: $(cat COMMIT.txt 2>/dev/null || echo tidak diketahui)"

echo "== [4/6] .env =="
if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env
  echo "BERHENTI DULU: .env baru dibuat dari contoh dan masih kosong."
  echo "Isi nilainya (dari pengaturan env Preview Vercel yang kamu pegang):"
  echo "  nano $DEST/.env"
  echo "Minimal terisi: EZRAB_ACCESS_CODE, EZRAB_ACCESS_SESSION_SECRET,"
  echo "AI_GATEWAY_TOKEN, kunci River/Atmo, SUPABASE_URL/ANON/SERVICE_ROLE."
  echo "Sesudah terisi, jalankan ulang: bash install.sh"
  exit 0
fi
chmod 600 .env
if ! grep -q '^EZRAB_ACCESS_CODE=.\+' .env; then
  echo "GAGAL: EZRAB_ACCESS_CODE masih kosong di .env — gerbang akan fail-closed."
  echo "Isi dulu: nano $DEST/.env lalu jalankan ulang skrip ini."
  exit 1
fi

echo "== [5/6] Nyalakan kontainer =="
docker compose up -d --build
sleep 5
docker compose ps

echo "== [6/6] Cek kesehatan =="
for i in $(seq 1 20); do
  if curl -fs "https://$HOST/api/ai/engine-status" >/tmp/ezrab-health.json 2>/dev/null; then
    echo "Sehat: $(cat /tmp/ezrab-health.json)"
    break
  fi
  sleep 3
  [ "$i" = 20 ] && { echo "Belum sehat. Lihat log: docker compose -f $DEST/docker-compose.yml logs --tail 50"; exit 1; }
done

echo
echo "Staging hidup: https://$HOST"
echo "Buka URL itu, masukkan kode aksesmu sendiri, lalu verifikasi:"
echo "  bash $DEST/test-adapter.sh   (uji gerbang + API dari dalam server)"
