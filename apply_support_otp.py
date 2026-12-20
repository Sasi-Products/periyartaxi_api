from pathlib import Path

def replace(text, old, new):
    if text.count(old) != 1:
        raise SystemExit(f'Expected one matching source anchor; no existing files changed: {old[:100]}')
    return text.replace(old, new, 1)

paths = [Path('src/services/registrationToast.js'), Path('src/controllers/authController.js'), Path('src/routes/authRoutes.js')]
for p in paths:
    if not p.is_file(): raise SystemExit(f'Missing {p}; run in backend project root')
a,b,c = [p.read_text() for p in paths]
if all('supportLoginOtp' in s for s in [a,b,c]):
    print('Support OTP patch already present; inspect git diff.'); raise SystemExit(0)
a=replace(a,"import crypto from 'node:crypto';","import crypto from 'node:crypto';\nimport { verifySupportLoginOtp } from './supportLoginOtp.js';\nimport { supportLoginEnabled } from './supportLoginOtpPolicy.js';")
a=replace(a,'  if (!await available(phone)) unavailable();',"  if (!await available(phone)) { if (!supportLoginEnabled()) unavailable(); return {message:'Contact Periyar Taxi support for your one-time sign-in code.',expiresInSeconds:300,registrationOnly:false}; }")
a=replace(a,"  try {\n    const result = await sequelize.transaction", "  if (!await available(phone)) {\n    if (!supportLoginEnabled()) unavailable();\n    const result = await verifySupportLoginOtp(phone,code);\n    if (!result) fail(401,'Invalid or expired sign-in code. Contact support for a new code.','OTP_INVALID');\n    return result;\n  }\n  try {\n    const result = await sequelize.transaction")
b=replace(b,"import { registrationToastRequested, REGISTRATION_HASH_PREFIX } from '../services/registrationToastPolicy.js';", "import { registrationToastRequested, REGISTRATION_HASH_PREFIX } from '../services/registrationToastPolicy.js';\nimport { SUPPORT_LOGIN_PREFIX } from '../services/supportLoginOtpPolicy.js';")
b=replace(b,'{ [Op.notLike]: `${REGISTRATION_HASH_PREFIX}%` }]','{ [Op.notLike]: `${REGISTRATION_HASH_PREFIX}%` }, { [Op.notLike]: `${SUPPORT_LOGIN_PREFIX}%` }]')
c=replace(c,"import express from 'express';","import express from 'express';\nimport { issueSupportLoginOtp } from '../services/supportLoginOtp.js';")
anchor="r.post('/otp/verify',"
if c.count(anchor)!=1: raise SystemExit('Unexpected auth routes; no existing files changed')
c=replace(c,anchor,"r.post('/support-otp/:id',auth,role('SUPER_ADMIN'),rateLimit({windowMs:15*60_000,limit:10,standardHeaders:'draft-7',legacyHeaders:false}),issueSupportLoginOtp);\n"+anchor)
for p,s in zip(paths,[a,b,c]): p.write_text(s)
print('Updated registration service, auth controller and auth routes. Review git diff before committing.')
