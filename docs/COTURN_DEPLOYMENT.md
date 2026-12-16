# HRTA PORTAL — COTURN SELF-HOSTED STUN/TURN DEPLOYMENT GUIDE

## 1. Executive Overview & Target Specifications

This guide details the deployment, configuration, authentication, and security hardening of an open-source **Coturn** STUN/TURN media relay server for the **AegisCBT Examination Platform Portal**.

### Load & Capacity Sizing
- **Target Concurrent Exam Load:** 3–4 concurrent students across 4–5 active examination sessions.
- **Estimated Relay Bandwidth per Student Video Track:** ~500 kbps – 1.5 Mbps (720p 30fps WebRTC video + Opus audio).
- **Total Concurrent Bandwidth:** ~6 – 10 Mbps peak throughput.
- **Minimum Server Hardware Requirements:** 
  - 1 vCPU / 1 GB RAM (e.g., Hetzner CX22, DigitalOcean Droplet, AWS t4g.micro).
  - 100 Mbps network interface.
  - OS: Ubuntu 22.04 LTS or Ubuntu 24.04 LTS.

---

## 2. Infrastructure & Hosting Requirements

> [!IMPORTANT]
> **Networking & Hosting Notice:**
> Coturn requires binding to raw UDP and TCP sockets and opening custom port ranges (UDP 3478, TCP 3478, UDP 49152-65535). 
> - **Platform Limitation:** Web hosting platforms such as Render Free/Standard web services, Heroku, or Cloudflare Workers ONLY expose standard HTTP/HTTPS ports (80/443 or 10000) and **CANNOT host Coturn**.
> - **Deployment Architecture:** HRTA Express backend can remain on your primary app server (e.g., Render/Linux VPS). Coturn must be installed on a standalone Linux VPS or dedicated host with a public IPv4 address.

### Required Network Ports & Firewall Rules

| Port / Range | Protocol | Service | Description | Direction |
| :--- | :--- | :--- | :--- | :--- |
| `3478` | **UDP** | STUN / TURN | Standard STUN/TURN binding | Inbound |
| `3478` | **TCP** | TURN (TCP) | TURN over TCP (for strict corporate/school firewalls) | Inbound |
| `5349` | **TCP** | TURNS (TLS) | Secure TURN over TLS (optional with SSL cert) | Inbound |
| `49152:65535` | **UDP** | TURN Relay | WebRTC ephemeral media relay ports | Inbound |
| `80`, `443` | **TCP** | Certbot | Let's Encrypt SSL certificate issuance | Inbound |

---

## 3. Installation & Coturn Configuration

### Step 3.1: Install Coturn via Official Ubuntu Package Manager

Execute on your Linux Coturn host server:

```bash
sudo apt-get update && sudo apt-get install -y coturn ufw
```

### Step 3.2: Configure System Autostart

Edit `/etc/default/coturn` to enable the daemon:

```bash
sudo nano /etc/default/coturn
```

Ensure the following line is set:
```ini
TURNSERVER_ENABLED=1
```

### Step 3.3: Production `turnserver.conf` Template

Backup existing configuration and create `/etc/turnserver.conf`:

```bash
sudo mv /etc/turnserver.conf /etc/turnserver.conf.bak
sudo nano /etc/turnserver.conf
```

Paste the following production configuration (replace `turn.YOUR_DOMAIN_HERE` and `YOUR_SHARED_HMAC_SECRET` with your actual domain and a secure random 64-character secret):

```ini
# =================================================================
# HRTA PORTAL — COTURN PRODUCTION CONFIGURATION
# =================================================================

# Server Listening IP & Ports
listening-port=3478
tls-listening-port=5349
listening-ip=0.0.0.0

# Public IP Assignment (Replace with your actual Public IPv4 address)
# external-ip=YOUR_PUBLIC_IPV4_ADDRESS

# Domain Realm
realm=turn.YOUR_DOMAIN_HERE
server-name=hrta-coturn-relay

# Authentication Scheme: Dynamic HMAC-SHA1 REST Secret (RFC 5389 / REST API)
use-auth-secret
static-auth-secret=YOUR_SHARED_HMAC_SECRET_32_BYTE_HEX_OR_BASE64

# Security & Anti-Abuse Protections
fingerprint
lt-cred-mech
no-cli
no-telnet
no-multicast-peers
no-stdout-log
log-file=/var/log/turnserver/turnserver.log
verbose

# Ephemeral Port Range for WebRTC Relays
min-port=49152
max-port=65535

# SSL / TLS Certificates (Optional for TURNS over port 5349)
# cert=/etc/letsencrypt/live/turn.YOUR_DOMAIN_HERE/fullchain.pem
# pkey=/etc/letsencrypt/live/turn.YOUR_DOMAIN_HERE/privkey.pem

# Denial of Service & Bandwidth Limits (Tailored for 3-4 concurrent candidates)
user-quota=10
total-quota=100
max-bps=3000000
```

---

## 4. Firewall Configuration (UFW)

Run the following commands to configure Uncomplicated Firewall (UFW):

```bash
# Enable SSH (Important: Do not lock yourself out!)
sudo ufw allow 22/tcp

# Coturn STUN/TURN Ports
sudo ufw allow 3478/udp
sudo ufw allow 3478/tcp
sudo ufw allow 5349/tcp

# Ephemeral Media Relay Ports
sudo ufw allow 49152:65535/udp

# Enable UFW
sudo ufw enable
sudo ufw status verbose
```

---

## 5. Starting & Service Verification

Start and verify Coturn status:

```bash
sudo systemctl restart coturn
sudo systemctl enable coturn
sudo systemctl status coturn
```

Inspect logs to verify startup:
```bash
sudo tail -f /var/log/turnserver/turnserver.log
```

---

## 6. Testing & Verifying STUN/TURN Functionality

### Method 1: Using Official `turnutils_uclient` (Command Line)

Run on a client machine or server:

```bash
# Test STUN binding
turnutils_uclient -S -p 3478 turn.YOUR_DOMAIN_HERE

# Test TURN REST relay authentication using username & generated HMAC signature
turnutils_uclient -u 1774320000:test_user -w GENERATED_HMAC_SIGNATURE -p 3478 turn.YOUR_DOMAIN_HERE
```

### Method 2: Web Browser Trickle-ICE Tester

1. Open WebRTC ICE candidate testing tool in Chrome/Firefox: `https://webrtc.github.io/samples/src/content/peerconnection/trickle-ice/`
2. Add STUN Server: `stun:turn.YOUR_DOMAIN_HERE:3478`
3. Add TURN Server: `turn:turn.YOUR_DOMAIN_HERE:3478?transport=udp`
4. Enter test Username and Credential generated by `/api/webrtc-config`.
5. Click **Gather candidates**.
6. **Expected Output:**
   - STUN test returns candidate type `srflx` (server reflexive).
   - TURN test returns candidate type `relay` (relayed via Coturn).

---

## 7. Connecting HRTA Backend to Coturn

In your HRTA Node.js backend environment variables (`.env`), set:

```env
# Standardized WebRTC & Coturn Credentials
WEBRTC_STUN_URL=stun:turn.YOUR_DOMAIN_HERE:3478
WEBRTC_TURN_URL=turn:turn.YOUR_DOMAIN_HERE:3478?transport=udp
WEBRTC_TURN_SECRET=YOUR_SHARED_HMAC_SECRET_32_BYTE_HEX_OR_BASE64
```

When `WEBRTC_TURN_SECRET` is set, HRTA Express server automatically generates dynamic, short-lived HMAC-SHA1 credentials per student session, preventing open relay abuse.

---

## 8. Bandwidth Monitoring & Production Security

1. **Log Rotation:** Set up logrotate for Coturn logs in `/etc/logrotate.d/coturn` to prevent disk fill.
2. **Credential Rotation:** Rotate `static-auth-secret` and `WEBRTC_TURN_SECRET` annually or whenever infrastructure keys change.
3. **Bandwidth Monitoring:** Monitor network interface bandwidth using `nload` or `iftop`.
