import unittest,tempfile,pathlib,importlib.util,zipfile,json,hashlib
spec=importlib.util.spec_from_file_location('deploy',pathlib.Path(__file__).with_name('apply_phase1.py'));deploy=importlib.util.module_from_spec(spec);spec.loader.exec_module(deploy)
class DeploymentTest(unittest.TestCase):
 def package(self,root,files):
  archive=root/'update.zip';manifest={'projectKind':'backend','files':{n:hashlib.sha256(b).hexdigest() for n,b in files.items()}}
  with zipfile.ZipFile(archive,'w') as z:
   for n,b in files.items():z.writestr(n,b)
   z.writestr('deployment/phase1-manifest.json',json.dumps(manifest))
  return archive
 def test_backup_and_rollback_restore_changed_and_remove_new(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d);project=p/'project';project.mkdir();(project/'old.js').write_bytes(b'original local edits');(project/'.env').write_bytes(b'JWT_SECRET=local-secret-not-delivered');a=self.package(p,{'old.js':b'new','nested/added.js':b'added'})
   deploy.apply(project,a,'backend');self.assertEqual((project/'old.js').read_bytes(),b'new');deploy.rollback(project,'backend');self.assertEqual((project/'old.js').read_bytes(),b'original local edits');self.assertFalse((project/'nested/added.js').exists());self.assertFalse((project/'deployment/phase1-manifest.json').exists());self.assertEqual((project/'.env').read_bytes(),b'JWT_SECRET=local-secret-not-delivered')
 def test_traversal_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d);project=p/'project';project.mkdir();a=self.package(p,{'../escape':b'bad'})
   with self.assertRaises(SystemExit):deploy.apply(project,a,'backend')
   self.assertFalse((p/'escape').exists())
 def test_manifest_checksum_rejected(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d);project=p/'project';project.mkdir();a=p/'bad.zip'
   with zipfile.ZipFile(a,'w') as z:z.writestr('a.txt',b'altered');z.writestr('deployment/phase1-manifest.json',json.dumps({'projectKind':'backend','files':{'a.txt':'0'*64}}))
   with self.assertRaises(SystemExit):deploy.apply(project,a,'backend')
   self.assertFalse((project/'a.txt').exists())
 def test_new_local_changes_block_rollback_without_overwriting(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d);project=p/'project';project.mkdir();a=self.package(p,{'a.txt':b'new'})
   deploy.apply(project,a,'backend');(project/'a.txt').write_text('local change')
   with self.assertRaises(SystemExit):deploy.rollback(project,'backend')
   self.assertEqual((project/'a.txt').read_text(),'local change')
if __name__=='__main__':unittest.main()
