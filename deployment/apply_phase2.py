#!/usr/bin/env python3
"""Verified partial Phase 2 overlay. Does not run migrations or enable financial flags."""
import argparse,hashlib,json,os,shutil,sys,tempfile,zipfile
from pathlib import Path,PurePosixPath
from datetime import datetime

def sha(data):return hashlib.sha256(data).hexdigest()
def matches(root,kind):
 try:
  if kind in ('backend','crm'):
   name=json.loads((root/'package.json').read_text())['name']
   return name=={'backend':'periyar-taxi-api','crm':'periyar-taxi-web'}[kind] and (root/('src/index.js' if kind=='backend' else 'vite.config.js')).is_file()
  text=(root/'settings.gradle.kts').read_text()
  expected='PeriyarTaxi' if kind=='customer' else 'PeriyarTaxiDriver'
  return ('rootProject.name = "'+expected+'"') in text and (root/'gradlew').is_file() and (root/'shared').is_dir()
 except (OSError,KeyError,ValueError):return False

def locate(kind):
 current=Path.cwd().resolve()
 if matches(current,kind):return current
 parent=Path.home()/'Desktop/Websites/Periyar Taxi'
 candidates=[p.resolve() for p in parent.iterdir() if p.is_dir() and not p.is_symlink() and not p.name.startswith('.') and matches(p,kind)] if parent.is_dir() else []
 if len(candidates)!=1:raise SystemExit('Expected one '+kind+' project under '+str(parent)+'; found '+str(len(candidates))+'. Run from the intended project root to disambiguate.')
 return candidates[0]

def safe(root,name):
 path=PurePosixPath(name)
 if path.is_absolute() or '..' in path.parts or '\\' in name or not name or any(p in ('','.','node_modules','.git','.gradle','build','dist','__MACOSX') for p in path.parts):raise ValueError('Unsafe archive path: '+name)
 if any(p=='.env' or p.endswith(('.jks','.keystore','.pem','.p12')) for p in path.parts):raise ValueError('Protected configuration in archive')
 target=root.joinpath(*path.parts)
 for ancestor in [target,*target.parents]:
  if ancestor==root.parent:break
  if ancestor.is_symlink():raise ValueError('Symlink target refused: '+name)
 if not target.resolve().is_relative_to(root):raise ValueError('Target escapes root')
 return target

def rollback(root,receipt):
 record=json.loads(receipt.read_text())
 if record['root']!=str(root):raise ValueError('Rollback receipt belongs to another project')
 backup=receipt.parent
 for name,info in record['files'].items():
  target=safe(root,name)
  actual=sha(target.read_bytes()) if target.exists() else None
  if actual not in (info['installed'],info['before']):raise ValueError('File changed since deployment; review before rollback: '+name)
  if info['before'] is not None and sha((backup/'files'/name).read_bytes())!=info['before']:raise ValueError('Backup integrity check failed: '+name)
 for name,info in record['files'].items():
  target=safe(root,name)
  if info['before'] is None:target.unlink(missing_ok=True)
  else:
   source=backup/'files'/name
   if sha(source.read_bytes())!=info['before']:raise ValueError('Backup integrity check failed')
   target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(source,target)
 record['state']='ROLLED_BACK';receipt.write_text(json.dumps(record,indent=2));print('Source rollback completed. Reinstall original dependencies from the restored lockfile. Database unchanged.')

def main():
 parser=argparse.ArgumentParser();parser.add_argument('kind',choices=['backend','crm','customer','driver']);parser.add_argument('archive');parser.add_argument('--locate',action='store_true');parser.add_argument('--rollback',type=Path);args=parser.parse_args()
 root=locate(args.kind)
 if args.locate:print(root);return
 if args.rollback:rollback(root,args.rollback.resolve());return
 archive=Path(args.archive).expanduser().resolve()
 with zipfile.ZipFile(archive) as z:
  if z.testzip():raise ValueError('ZIP integrity failed')
  if len(z.namelist())!=len(set(z.namelist())):raise ValueError('Duplicate ZIP entries')
  manifest=json.loads(z.read('deployment/phase2-manifest.json'))
  if manifest['project']!=args.kind:raise ValueError('Archive is for another project')
  payload=manifest['files'];expected=set(payload)|{'deployment/phase2-manifest.json'}
  if set(z.namelist())!=expected:raise ValueError('Unexpected archive contents')
  changes={}
  for name,info in payload.items():
   target=safe(root,name);data=z.read(name)
   if sha(data)!=info['sha256']:raise ValueError('Payload integrity mismatch: '+name)
   actual=sha(target.read_bytes()) if target.exists() else None
   if actual==info['sha256']:continue
   if actual!=info['before']:raise ValueError('Local file differs from submitted baseline. No files changed. Review '+name)
   changes[name]={'before':actual,'installed':info['sha256']}
  # The manifest is metadata and can change independently of source baseline validation.
  meta='deployment/phase2-manifest.json';target=safe(root,meta);raw=z.read(meta)
  if not target.exists() or target.read_bytes()!=raw:changes[meta]={'before':sha(target.read_bytes()) if target.exists() else None,'installed':sha(raw)}
  if not changes:print('Already applied; no source files changed.');return
  backup=root/'.periyar-phase2-delivery-backups'/datetime.now().strftime('%Y%m%d_%H%M%S_%f');backup.mkdir(parents=True,mode=0o700)
  for name,info in changes.items():
   target=safe(root,name)
   if info['before'] is not None:
    dest=backup/'files'/name;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(target,dest)
  receipt=backup/'receipt.json';record={'root':str(root),'project':args.kind,'zipSha256':sha(archive.read_bytes()),'state':'PREPARED','files':changes};receipt.write_text(json.dumps(record,indent=2))
  try:
   for name in changes:
    target=safe(root,name);target.parent.mkdir(parents=True,exist_ok=True)
    data=z.read(name)
    with tempfile.NamedTemporaryFile(dir=target.parent,delete=False) as temp:temp.write(data);temporary=Path(temp.name)
    os.chmod(temporary,(target.stat().st_mode&0o777) if target.exists() else 0o644);os.replace(temporary,target)
   record['state']='APPLIED';receipt.write_text(json.dumps(record,indent=2))
  except Exception:
   rollback(root,receipt);raise
 print('Verified project root:',root);print('Source backup and rollback receipt:',receipt);print('Partial Phase 2 source overlay applied. No migration or feature activation performed.')
if __name__=='__main__':
 try:main()
 except Exception as error:raise SystemExit(str(error))
