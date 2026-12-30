import sys,os,json,zipfile,hashlib,pathlib,subprocess,datetime,shutil,tempfile,time,urllib.request,signal
P=pathlib.Path
BASE=P.home()/'Desktop/Websites/Periyar Taxi'
IDENTITIES={'backend':'periyar-taxi-api','crm':'periyar-taxi-web','customer':'PeriyarTaxi','driver':'PeriyarTaxiDriver'}
def die(s):raise SystemExit(s)
def digest(b):return hashlib.sha256(b).hexdigest()
def identity(root,kind):
 try:
  if kind in ['backend','crm']:return json.loads((root/'package.json').read_text()).get('name')==IDENTITIES[kind]
  import re
  s=(root/'settings.gradle.kts').read_text()
  return bool(re.search(r'rootProject.name\s*=\s*"'+IDENTITIES[kind]+r'"',s)) and (root/'androidApp/build.gradle.kts').exists()
 except (OSError,ValueError):return False
def locate(kind):
 override=os.environ.get('PERIYAR_PROJECT_ROOT')
 if override:
  root=P(override).expanduser().resolve()
  if not identity(root,kind):die('PERIYAR_PROJECT_ROOT does not match '+IDENTITIES[kind])
  return root
 if not BASE.is_dir():die('Project parent directory is missing: '+str(BASE))
 matches=[]
 for directory,folders,files in os.walk(BASE):
  root=P(directory);folders[:]=[d for d in folders if not d.startswith('.') and d not in ['node_modules','build','uploads','private','backups','Phase1_Delivery'] and len(root.relative_to(BASE).parts)<4]
  if identity(root,kind):matches.append(root.resolve());folders[:]=[]
 if len(matches)!=1:die('Expected one project with identity '+IDENTITIES[kind]+', found '+str(len(matches))+'. Set PERIYAR_PROJECT_ROOT to the existing root; nothing was changed.')
 print('Verified project root: '+str(matches[0]),file=sys.stderr);return matches[0]
def values(root):
 result={}
 if (root/'.env').exists():
  for l in (root/'.env').read_text().splitlines():
   if '=' in l and not l.lstrip().startswith('#'):
    k,v=l.split('=',1);result[k.strip().removeprefix('export ')]=v.strip().strip('"\'')
 return result
def run(root,args,env=None):subprocess.run(args,cwd=root,env=env,check=True)
def port(root):
 n=values(root).get('PORT','8081')
 if not n.isdigit() or not 1<=int(n)<=65535:die('Invalid existing backend PORT')
 return n
def stop_backend(root):
 if not shutil.which('lsof'):return
 result=subprocess.run(['lsof','-t','-iTCP:'+port(root),'-sTCP:LISTEN'],capture_output=True,text=True)
 for pid in set(result.stdout.split()):
  cwd=subprocess.run(['lsof','-a','-p',pid,'-d','cwd','-Fn'],capture_output=True,text=True).stdout
  command=subprocess.run(['ps','-p',pid,'-o','comm='],capture_output=True,text=True).stdout.strip()
  if 'n'+str(root)+'\n' not in cwd or 'node' not in command:die('The existing backend port is used by another process. Stop it safely before deployment.')
  print('Stopping the verified local backend process '+pid,file=sys.stderr);os.kill(int(pid),signal.SIGTERM)
  for _ in range(50):
   try:os.kill(int(pid),0)
   except ProcessLookupError:break
   time.sleep(.1)
  else:die('Backend did not stop; no forced termination was used.')
def safe_member(name):
 q=pathlib.PurePosixPath(name)
 return not q.is_absolute() and '..' not in q.parts and '\\' not in name and not any(p in ['.git','node_modules','.gradle','build'] for p in q.parts) and not name.startswith('/')
def apply(root,archive,kind):
 archive=P(archive).expanduser().resolve()
 if not archive.is_file():die('Update ZIP missing: '+str(archive))
 with zipfile.ZipFile(archive) as z:
  if z.testzip():die('Corrupted update ZIP')
  names=z.namelist()
  if len(set(names))!=len(names) or any(not safe_member(n) for n in names):die('Unsafe or duplicate ZIP paths')
  manifest=json.loads(z.read('deployment/phase1-manifest.json'))
  if manifest['projectKind']!=kind:die('This ZIP does not match the requested project')
  entries=manifest['files']
  if set(names)!=set(entries)|{'deployment/phase1-manifest.json'}:die('ZIP contents differ from manifest')
  for name,h in entries.items():
   if digest(z.read(name))!=h:die('File checksum mismatch: '+name)
   dest=root/name
   if dest.is_symlink() or any(p.is_symlink() for p in dest.parents if p!=root.parent):die('Symlink destination requires review: '+name)
  stamp=datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d_%H%M%S_%f')
  backup=root/'.periyar-master-backups'/kind/stamp;backup.mkdir(parents=True,mode=0o700)
  snapshot=backup/'source-snapshot.zip'
  with zipfile.ZipFile(snapshot,'w',zipfile.ZIP_DEFLATED) as source_backup:
   for directory,folders,source_files in os.walk(root):
    folders[:]=[n for n in folders if not n.startswith('.periyar-') and n not in ['node_modules','.git','.gradle','.idea','build','dist','uploads','private','__pycache__']]
    for filename in source_files:
     source=P(directory)/filename
     if source.is_file() and not source.is_symlink() and source.suffix not in ['.zip','.apk']:
      source_backup.write(source,source.relative_to(root).as_posix())
  snapshot.chmod(0o600)
  receipt={'root':str(root),'kind':kind,'zipSha256':digest(archive.read_bytes()),'sourceBackup':str(snapshot),'files':{}}
  installed={**entries,'deployment/phase1-manifest.json':digest(z.read('deployment/phase1-manifest.json'))}
  for name,h in installed.items():
   dest=root/name
   if dest.exists() and digest(dest.read_bytes())==h:continue
   info={'existed':dest.exists(),'installedHash':h}
   if dest.exists():
    if not dest.is_file():die('File destination is a directory: '+name)
    save=backup/'files'/name;save.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(dest,save);info['beforeHash']=digest(dest.read_bytes())
   receipt['files'][name]=info
  for name in ['.env','keystore.properties','local.properties','gradle.properties']:
   if (root/name).is_file():
    d=backup/'preserved-config'/name;d.parent.mkdir(exist_ok=True);shutil.copy2(root/name,d);d.chmod(0o600)
  (backup/'receipt.json').write_text(json.dumps(receipt,indent=2))
  for name in receipt['files']:
   dest=root/name;dest.parent.mkdir(parents=True,exist_ok=True)
   mode=dest.stat().st_mode&0o777 if dest.exists() else 0o644
   temp=dest.with_name(dest.name+'.phase1-writing');temp.write_bytes(z.read(name));temp.chmod(mode);temp.replace(dest)
  target=root/'deployment/phase1-manifest.json';target.parent.mkdir(exist_ok=True);target.write_bytes(z.read('deployment/phase1-manifest.json'))
  print('Source backup and rollback receipt: '+str(backup),file=sys.stderr)
 return receipt

def env_additions(root):
 file=root/'.env';existing=values(root)
 for k in ['PHASE1_PAYMENTS_ENABLED','PHASE1_BOUNDARY_PICKUP_ENABLED']:
  if existing.get(k)=='true':die(k+' must be false during rollout. Disable this new flag and retry; existing secrets are preserved.')
 additions=[]
 for line in (root/'phase1-master.env.example').read_text().splitlines():
  if line and not line.startswith('#') and '=' in line and line.split('=',1)[0] not in existing:additions.append(line)
 if additions:
  with file.open('a') as f:f.write('\n# Periyar Phase 1 master additions\n'+'\n'.join(additions)+'\n')
  file.chmod(0o600)

def rollback(root,kind,chosen=None):
 folder=root/'.periyar-master-backups'/kind
 choices=sorted(folder.glob('*/receipt.json'))
 if chosen:
  receipt_path=P(chosen).resolve()/'receipt.json'
  if receipt_path not in choices:die('Rollback receipt is not a verified backup for this project')
 elif len(choices)==1:receipt_path=choices[0]
 else:die('Choose the backup directory explicitly as the second argument; '+str(len(choices))+' receipts exist. No files changed.')
 receipt=json.loads(receipt_path.read_text());backup=receipt_path.parent
 if receipt['root']!=str(root):die('Rollback root mismatch')
 for name,info in receipt['files'].items():
  dest=root/name
  if not dest.is_file() or digest(dest.read_bytes())!=info['installedHash']:die('Local edits after deployment detected: '+name+'. Preserve them and review rollback manually; nothing was restored.')
 for name,info in receipt['files'].items():
  dest=root/name
  if info['existed']:shutil.copy2(backup/'files'/name,dest)
  else:dest.unlink()
 print('Restored modified files and removed only the recorded new files. Existing .env and signing configuration were preserved. Database schema and financial data were retained.')

def main():
 if len(sys.argv)<2:die('Specify backend, crm, customer, driver, database, docs, or rollback-<project>')
 mode=sys.argv[1]
 if mode.startswith('rollback-'):
  kind=mode.removeprefix('rollback-');root=locate('backend' if kind=='database' else kind)
  if kind=='database':run(root,['node','scripts/master/database.js','rollback'])
  else:
   if kind=='backend':stop_backend(root)
   rollback(root,kind,sys.argv[2] if len(sys.argv)>2 else None)
  return
 if len(sys.argv)!=3:die('Pass the downloaded ZIP path as the second argument')
 kind='backend' if mode=='database' else mode
 if mode=='docs':
  root=BASE/'Phase1_Delivery';root.mkdir(parents=True,exist_ok=True);apply(root,sys.argv[2],'docs');print('Documentation: '+str(root));return
 root=locate(kind)
 if kind=='backend':
  for k in ['PHASE1_PAYMENTS_ENABLED','PHASE1_BOUNDARY_PICKUP_ENABLED','PHASE2_FINANCE_ENABLED']:
   if values(root).get(k)=='true':die('Disable '+k+' before this maintenance update. No secrets were modified.')
  stop_backend(root)
 receipt=apply(root,sys.argv[2],mode)
 if mode=='database':
  if not (root/'node_modules/sequelize').exists():run(root,['npm','ci'])
  for op in ['backup','preflight','migrate','postflight']:run(root,['node','scripts/master/database.js',op])
  return
 if kind=='backend':
  env_additions(root)
  if 'package-lock.json' in receipt['files'] or not (root/'node_modules').exists():run(root,['npm','ci'])
  for op in ['backup','preflight','migrate','postflight']:run(root,['node','scripts/master/database.js',op])
  run(root,['npm','run','check']);run(root,['npm','test'])
  logs=root/'.periyar-master-backups/backend-runtime.log'
  with logs.open('ab') as log:
   child=subprocess.Popen(['npm','start'],cwd=root,stdout=log,stderr=log,start_new_session=True)
  for _ in range(45):
   if child.poll() is not None:die('Backend exited; inspect '+str(logs))
   try:
    with urllib.request.urlopen('http://127.0.0.1:'+port(root)+'/api/health',timeout=2) as result:
     if json.load(result).get('status')=='ok':print('Backend started and health verified. Financial flags remain disabled.');return
   except (OSError,ValueError):pass
   time.sleep(1)
  die('Backend health timed out; inspect '+str(logs))
 elif kind=='crm':
  if not (root/'node_modules').exists() or 'package-lock.json' in receipt['files']:run(root,['npm','ci'])
  run(root,['npm','run','check']);run(root,['node','--test','tests/apiEndpoint.test.js','tests/mapPoints.test.js']);run(root,['npm','run','build']);run(root,['npm','run','dev'])
 else:
  backend=locate('backend');backend_port=port(backend)
  run(root,['bash','./gradlew',':shared:testDebugUnitTest',':androidApp:assembleDebug','-PPERIYAR_API_BASE_URL=http://127.0.0.1:'+backend_port+'/api/'])
  if not shutil.which('adb'):die('ADB is not installed. Install Android platform-tools before installing the APK.')
  metadata=json.loads((root/'androidApp/build/outputs/apk/debug/output-metadata.json').read_text());elements=metadata.get('elements',[])
  if len(elements)!=1:die('Expected one debug APK; review split outputs before installation')
  apk=root/'androidApp/build/outputs/apk/debug'/elements[0]['outputFile']
  if not apk.is_file():die('Generated APK is missing')
  run(root,['adb','install','-r',str(apk)]);run(root,['adb','reverse','tcp:'+backend_port,'tcp:'+backend_port]);run(root,['adb','shell','monkey','-p',metadata['applicationId'],'-c','android.intent.category.LAUNCHER','1'])
if __name__=='__main__':main()
