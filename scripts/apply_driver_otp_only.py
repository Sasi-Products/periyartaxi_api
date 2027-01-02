#!/usr/bin/env python3
"""Idempotently disable legacy driver password and Google sign-in endpoints.
Preserves existing customer auth, OTP routes, and all unrelated backend changes.
Run from the backend project root: python3 scripts/apply_driver_otp_only.py
"""
from pathlib import Path
import re

p = Path(__file__).resolve().parents[1] / 'src/routes/authRoutes.js'
if not p.is_file():
    raise SystemExit(f'Cannot find {p}')
s = p.read_text(encoding='utf-8')
route_names = ['driver-google', 'driver-password', 'driver-google-link/:id', 'driver-password-reset/:id']
removed = []
lines = []
for line in s.splitlines(keepends=True):
    if re.search(r"\b(?:r|router)\.post\s*\(\s*['\"]/(?:driver-google|driver-password|driver-google-link/:id|driver-password-reset/:id)['\"]", line):
        removed.append(line.strip())
        continue
    lines.append(line)
s = ''.join(lines)
# Delete only now-unused imports, retaining the customer Google routes.
for ident in ('driverPassword','driverGoogleLogin','issueDriverGoogleLink','resetDriverPassword'):
    s = re.sub(r'\b'+ident+r'\s*,\s*', '', s)
    s = re.sub(r',\s*'+ident+r'\b', '', s)
p.write_text(s,encoding='utf-8')
print(f'Driver OTP-only policy applied to {p}; removed {len(removed)} legacy route(s).')
