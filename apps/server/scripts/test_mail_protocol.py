#!/usr/bin/env python3
"""The mailbox worker against a real Dovecot, the mail server's own IMAP program.
Skipped where Dovecot is not installed. SMTP is a stand-in that keeps what would be sent."""
import base64,importlib.util,imaplib,os,pathlib,pwd,shutil,socket,subprocess,sys,tempfile,time,unittest
from email import message_from_bytes,policy
from email.message import EmailMessage
spec=importlib.util.spec_from_file_location('mail_protocol',pathlib.Path(__file__).with_name('mail-protocol.py'))
sys.dont_write_bytecode=True
mail=importlib.util.module_from_spec(spec);spec.loader.exec_module(mail)
USER='shop@example.com'
SENT=[]
class Smtp:
 refuse={}
 def __enter__(self): return self
 def __exit__(self,*_): return False
 def login(self,*_): pass
 def send_message(self,msg):
  to=[a for h in ('To','Cc','Bcc') for _,a in mail.getaddresses([msg.get(h,'')]) if a]
  SENT.append((to,msg));return self.refuse
@unittest.skipUnless(shutil.which('dovecot') and os.geteuid()==0,'needs Dovecot and root')
class Mailbox(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.dir=tempfile.mkdtemp(dir='/tmp');os.chmod(cls.dir,0o755)
  with socket.socket() as s: s.bind(('127.0.0.1',0));cls.port=s.getsockname()[1]
  nobody=pwd.getpwnam('nobody')
  os.makedirs(cls.dir+'/mail');os.chown(cls.dir+'/mail',nobody.pw_uid,nobody.pw_gid)
  pathlib.Path(cls.dir+'/conf').write_text(f'''
protocols = imap
listen = 127.0.0.1
base_dir = {cls.dir}/run
log_path = {cls.dir}/log
ssl = no
disable_plaintext_auth = no
default_login_user = nobody
default_internal_user = nobody
first_valid_uid = 1
mail_location = maildir:{cls.dir}/mail/%u
passdb {{
 driver = static
 args = password=right-password
}}
userdb {{
 driver = static
 args = uid={nobody.pw_uid} gid={nobody.pw_gid} home={cls.dir}/mail/%u
}}
namespace inbox {{
 inbox = yes
 separator = .
 mailbox Trash {{
  auto = subscribe
  special_use = \\\\Trash
 }}
 mailbox Drafts {{
  special_use = \\\\Drafts
 }}
}}
service imap-login {{
 chroot =
 inet_listener imap {{
  port = {cls.port}
 }}
 inet_listener imaps {{
  port = 0
 }}
}}
'''.replace('\\\\\\\\','\\\\').replace('\\\\','\\'))
  cls.server=subprocess.Popen(['dovecot','-F','-c',cls.dir+'/conf'],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,text=True)
  mail.open_imap=lambda:imaplib.IMAP4('127.0.0.1',cls.port,timeout=15)
  mail.open_smtp=Smtp
  for _ in range(100):
   try: mail.open_imap().logout();break
   except OSError: time.sleep(.1)
  else:
   cls.server.kill();log=pathlib.Path(cls.dir+'/log')
   raise RuntimeError('Dovecot did not start: '+cls.server.communicate()[1]+(log.read_text() if log.exists() else ''))
 @classmethod
 def tearDownClass(cls):
  cls.server.terminate();cls.server.wait(10);shutil.rmtree(cls.dir,ignore_errors=True)
 def setUp(self):
  SENT.clear();Smtp.refuse={}
  global USER
  USER=self.id().rsplit('.',1)[-1].replace('_','-')+'@example.com'
 def run_mail(self,action,**more): return mail.work({'username':USER,'password':'right-password','action':action,**more})
 def put(self,folder,msg,flags=''):
  c=mail.open_imap();c.login(USER,'right-password')
  self.assertEqual(c.append(folder,flags,None,msg if isinstance(msg,bytes) else msg.as_bytes())[0],'OK');c.logout()
 def note(self,subject,body='hello'):
  m=EmailMessage();m['From']='a@b.com';m['To']=USER;m['Subject']=subject;m['Date']='Mon, 01 Dec 2025 10:00:00 +0000';m.set_content(body);return m
 def test_wrong_password_is_told_apart_from_a_bad_request(self):
  with self.assertRaises(imaplib.IMAP4.error): mail.work({'username':USER,'password':'no','action':'login'})
  with self.assertRaises(mail.RefusedRequest): self.run_mail('messages',folder='Nowhere')
 def test_older_mail_and_search(self):
  for i in range(120): self.put('INBOX',self.note(f'Mail {i}','the parcel for Zoë' if i==3 else 'hello'),'\\Seen' if i%2 else '')
  first=self.run_mail('messages')
  self.assertEqual((len(first['messages']),first['more'],first['total']),(50,True,120))
  self.assertEqual(first['messages'][0]['subject'],'Mail 119')
  self.assertEqual([first['messages'][0]['seen'],first['messages'][1]['seen']],[True,False])
  second=self.run_mail('messages',before=first['messages'][-1]['id'])
  third=self.run_mail('messages',before=second['messages'][-1]['id'])
  self.assertEqual((second['messages'][0]['subject'],len(third['messages']),third['more']),('Mail 69',20,False))
  found=self.run_mail('messages',search='parcel for Zoë')
  self.assertEqual([m['subject'] for m in found['messages']],['Mail 3'])
  self.assertEqual(self.run_mail('messages',search='" ALL')['messages'],[])
 def test_several_people_copy_and_hidden_copy(self):
  Smtp.refuse={'gone@x.com':(550,b'no')}
  out=self.run_mail('send',to='One <one@x.com>; two@x.com',cc='three@x.com',bcc='boss@x.com, gone@x.com',subject='Hi',body='text',inReplyTo='<q@x.com>',references='<p@x.com>')
  self.assertEqual(SENT[0][0],['one@x.com','two@x.com','three@x.com','boss@x.com','gone@x.com'])
  self.assertEqual((out['refused'],out['saved']),(['gone@x.com'],True))
  self.assertEqual((SENT[0][1]['In-Reply-To'],SENT[0][1]['References']),('<q@x.com>','<p@x.com> <q@x.com>'))
  kept=self.run_mail('messages',folder='Sent')['messages'][0]
  self.assertRegex(kept['date'],r'^\w{3}, \d\d \w{3} \d{4} ');self.assertTrue(kept['seen'])
  for bad in ('not an address','a@b','x@y.com, bad@','a@b.com\nBcc: c@d.com','',' ; ,'):
   with self.assertRaises(mail.RefusedRequest): self.run_mail('send',to=bad,subject='s',body='b')
  with self.assertRaises(mail.RefusedRequest): self.run_mail('send',to=','.join(f'a{i}@x.com' for i in range(51)),subject='s',body='b')
 def test_draft_is_reopened_replaced_and_gone_once_sent(self):
  self.run_mail('draft',to='one@x.com, two@',cc='c@x.com',subject='First',body='a',attachments=[{'name':'f.txt','type':'text/plain','data':base64.b64encode(b'file').decode()}])
  drafts=lambda:self.run_mail('messages',folder='Drafts')
  one=drafts();self.assertNotEqual(one['messages'][0]['date'],'')
  full=self.run_mail('message',folder='Drafts',uid=one['messages'][0]['id'])
  self.assertEqual(full['to'],'one@x.com')
  self.assertEqual((full['cc'],full['body'].strip(),[a['name'] for a in full['attachments']]),('c@x.com','a',['f.txt']))
  self.run_mail('draft',to='one@x.com',subject='Second',body='b',draftUid=full['id'],draftValidity=full['uidValidity'])
  two=drafts();self.assertEqual([m['subject'] for m in two['messages']],['Second'])
  self.run_mail('draft',subject='Other',body='c',draftUid=two['messages'][0]['id'],draftValidity='1')
  self.assertEqual(drafts()['total'],2)
  self.run_mail('send',to='one@x.com',subject='Second',body='b',draftUid=two['messages'][0]['id'],draftValidity=two['uidValidity'])
  self.assertEqual([m['subject'] for m in drafts()['messages']],['Other'])
 def test_delete_goes_to_trash_then_for_good_and_move(self):
  for i in range(3): self.put('INBOX',self.note(f'Mail {i}'))
  ids=[m['id'] for m in self.run_mail('messages')['messages']]
  self.assertFalse(self.run_mail('delete',folder='INBOX',uids=ids[:2])['permanent'])
  self.assertEqual(self.run_mail('messages')['total'],1)
  trash=self.run_mail('messages',folder='Trash');self.assertEqual(trash['total'],2)
  self.assertTrue(self.run_mail('delete',folder='Trash',uid=trash['messages'][0]['id'])['permanent'])
  self.run_mail('move',folder='Trash',uid=trash['messages'][1]['id'],target='INBOX')
  self.assertEqual((self.run_mail('messages',folder='Trash')['total'],self.run_mail('messages')['total']),(0,2))
  with self.assertRaises(mail.RefusedRequest): self.run_mail('move',folder='INBOX',uid=ids[2],target='Nowhere')
  with self.assertRaises(mail.RefusedRequest): self.run_mail('delete',folder='INBOX',uid='1:*')
 def test_designed_mail_keeps_its_look_and_pictures(self):
  m=self.note('News','plain words');m.add_alternative('<b>Hi</b><img src="cid:logo"><script>x</script>',subtype='html')
  m.get_payload()[1].add_related(b'PNG','image','png',cid='<logo>')
  self.put('INBOX',m)
  full=self.run_mail('message',uid=self.run_mail('messages')['messages'][0]['id'])
  self.assertEqual(full['body'].strip(),'plain words');self.assertIn('data:image/png;base64,UE5H',full['html']);self.assertEqual(full['attachments'],[])
 def test_folder_kinds_come_from_the_server(self):
  self.assertIn({'id':'Trash','name':'Trash','use':'trash'},self.run_mail('folders')['folders'])
if __name__=='__main__': unittest.main()
