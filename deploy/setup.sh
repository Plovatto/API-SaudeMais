#!/usr/bin/env bash
set -euo pipefail

SOURCE_DIR=$(dirname "$(readlink --canonicalize "${BASH_SOURCE[0]}")")
APP_DIR=/opt/saudemais
CONFIG_DIR=/etc/saudemais
STATE_DIR=/var/lib/saudemais
SWAP_FILE=/swapfile

if [[ $EUID -ne 0 || -z ${SUDO_USER:-} || $SUDO_USER == root ]]; then
  echo "Run with sudo from a regular user" >&2
  exit 1
fi

if [[ ! -s $(getent passwd "$SUDO_USER" | cut --delimiter : --fields 6)/.ssh/authorized_keys ]]; then
  echo "$SUDO_USER has no authorized SSH key; aborting to avoid losing access" >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a

apt-get update
apt-get full-upgrade --yes
apt-get install --yes docker.io docker-compose-v2 fail2ban ufw unattended-upgrades sysstat

install --mode 644 "$SOURCE_DIR/system/apt.conf" /etc/apt/apt.conf.d/52saudemais
install --mode 644 "$SOURCE_DIR/system/sshd.conf" /etc/ssh/sshd_config.d/00-saudemais.conf
echo "AllowUsers $SUDO_USER" >>/etc/ssh/sshd_config.d/00-saudemais.conf
mkdir --parents /run/sshd
sshd -t
systemctl try-reload-or-restart ssh

ufw default deny incoming
ufw default allow outgoing
for port in 22 80 443; do
  ufw allow "$port/tcp"
done
ufw --force enable

install --mode 644 "$SOURCE_DIR/system/fail2ban.conf" /etc/fail2ban/jail.d/saudemais.conf
systemctl enable fail2ban
systemctl restart fail2ban

if [[ ! -e $SWAP_FILE ]]; then
  fallocate --length 2G "$SWAP_FILE"
  chmod 600 "$SWAP_FILE"
  mkswap "$SWAP_FILE"
  swapon "$SWAP_FILE"
  echo "$SWAP_FILE none swap sw 0 0" >>/etc/fstab
fi
install --mode 644 "$SOURCE_DIR/system/sysctl.conf" /etc/sysctl.d/99-saudemais.conf
sysctl --system >/dev/null

sed --in-place 's/ENABLED="false"/ENABLED="true"/' /etc/default/sysstat
systemctl enable --now sysstat docker

install --directory --mode 755 "$APP_DIR" "$STATE_DIR"
install --directory --mode 700 "$CONFIG_DIR"
install --mode 644 "$SOURCE_DIR/compose.yaml" "$SOURCE_DIR/Caddyfile" "$APP_DIR/"
for name in site api jobs; do
  if [[ ! -e $CONFIG_DIR/$name.env ]]; then
    install --mode 600 "$SOURCE_DIR/env/$name.env.example" "$CONFIG_DIR/$name.env"
  fi
done
if [[ ! -e $STATE_DIR/current ]]; then
  touch "$STATE_DIR/hold"
fi
install --mode 755 "$SOURCE_DIR/saudemais.sh" /usr/local/bin/saudemais

install --mode 644 "$SOURCE_DIR"/systemd/* /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now saudemais-update.timer saudemais-job@lab-simulator.timer saudemais-job@sign-simulator.timer

echo "Setup finished"
[[ -e /var/run/reboot-required ]] && echo "Reboot required: sudo reboot"
exit 0
