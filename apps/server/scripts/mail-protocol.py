#!/usr/bin/env python3
"""Restricted mailbox protocol worker: reads JSON from stdin, never CLI secrets."""
import base64,email,html,imaplib,json,re,smtplib,ssl,sys,time
from email import policy
from email.message import EmailMessage
from email.utils import format_datetime,getaddresses,make_msgid
from datetime import datetime,timezone
class MailDeliveryError(Exception): pass
class RefusedRequest(ValueError):
 """A bad request made after the mailbox password was accepted."""
from html.parser import HTMLParser
class PlainHTML(HTMLParser):
 def __init__(self):
  super().__init__();self.text=[];self.skip=0
 def handle_starttag(self,tag,attrs):
  if tag in ('script','style'): self.skip+=1
  elif tag in ('p','br','li','div'): self.text.append('\n')
 def handle_endtag(self,tag):
  if tag in ('script','style'): self.skip=max(0,self.skip-1)
 def handle_data(self,value):
  if not self.skip: self.text.append(value)

# A LIST row contains FLAGS, a DELIMITER and then the mailbox name.
# The name can be a quoted string or an unquoted atom; split(' "') mistakes
# the quoted delimiter for the name on responses like: (\HasNoChildren) "/" INBOX.
_LIST_ROW=re.compile(rb'^\s*\(([^)]*)\)\s+(?:"(?:\\.|[^"\\])*"|NIL)\s+("(?:\\.|[^"\\])*"|[^\s]+)\s*$',re.I)
_LIST_LITERAL=re.compile(rb'^\s*\(([^)]*)\)\s+(?:"(?:\\.|[^"\\])*"|NIL)\s+\{\d+\}\s*$',re.I)
def parse_imap_folders(rows):
 folders=[]
 for row in rows or []:
  literal=None
  if isinstance(row,tuple):
   if len(row)!=2 or not isinstance(row[0],bytes) or not isinstance(row[1],bytes): continue
   match=_LIST_LITERAL.fullmatch(row[0])
   if not match: continue
   flags=match.group(1);literal=row[1]
  else:
   if not isinstance(row,bytes): continue
   match=_LIST_ROW.fullmatch(row)
   if not match: continue
   flags=match.group(1)
  if b'\\noselect' in flags.lower(): continue
  name=literal if literal is not None else match.group(2)
  if name.upper()==b'NIL': continue
  if literal is None and name.startswith(b'"'):
   name=re.sub(rb'\\(.)',lambda m:m.group(1),name[1:-1])
  decoded=name.decode('utf8','replace')
  if not decoded or len(decoded)>200 or any(ch in decoded for ch in '\r\n\0'): continue
  folder={'id':decoded,'name':decoded}
  use=next((known for known in ('trash','drafts','sent','junk') if b'\\'+known.encode() in flags.lower().split()),None)
  if use: folder['use']=use
  folders.append(folder)
 return folders

def imap_mailbox_arg(folder):
 # imaplib does not quote SELECT arguments automatically.
 return '"' + folder.replace('\\','\\\\').replace('"','\\"') + '"'

HOST='mail.unesolutions.co.uk'
MAX=32*1024*1024
MAX_FILES=20*1024*1024
PAGE=50
MAX_RECIPIENTS=50
ACTIONS=('login','folders','messages','message','mark_read','delete','move','send','draft')
_ADDRESS=re.compile(r'[A-Za-z0-9.!#$%&\'*+/=?^_`{|}~-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}')

def open_imap(): return imaplib.IMAP4_SSL(HOST,993,ssl_context=ssl.create_default_context(),timeout=15)
def open_smtp():
 smtp=smtplib.SMTP(HOST,587,timeout=20)
 smtp.starttls(context=ssl.create_default_context())
 return smtp

def folder_name(value):
 if not isinstance(value,str) or not value or len(value)>200 or any(ch in value for ch in '\r\n\0'): raise RefusedRequest('Invalid folder')
 return value
def uid_text(value,label='Invalid message ID'):
 value=str(value if value is not None else '')
 if not value.isascii() or not value.isdecimal() or len(value)>19: raise RefusedRequest(label)
 return value
def uid_list(r):
 values=r.get('uids') if isinstance(r.get('uids'),list) else [r.get('uid')]
 if not 1<=len(values)<=100: raise RefusedRequest('Invalid message ID')
 return ','.join(uid_text(value) for value in values)
def select(client,folder,readonly=True):
 status,_=client.select(imap_mailbox_arg(folder_name(folder)),readonly=readonly)
 if status!='OK': raise RefusedRequest('Folder not found')
 _,rows=client.response('UIDVALIDITY')
 value=(rows or [b''])[0]
 return value.decode('ascii','replace') if isinstance(value,bytes) else str(value or '')
def special_folder(client,use,fallback):
 """The server's own Trash/Drafts/Sent folder, made on first use."""
 status,rows=client.list()
 folders=parse_imap_folders(rows) if status=='OK' else []
 found=next((f['id'] for f in folders if f.get('use')==use),None) or next((f['id'] for f in folders if f['id'].lower()==fallback.lower()),None)
 if found: return found
 try: client.create(fallback);client.subscribe(fallback)
 except imaplib.IMAP4.error: pass
 return fallback
def expunge(client,uids):
 status,_=client.uid('store',uids,'+FLAGS.SILENT','(\\Deleted)')
 if status!='OK': raise RuntimeError()
 # UID EXPUNGE removes only these messages, never others someone else marked.
 status,_=client.uid('expunge',uids)
 if status!='OK': raise RuntimeError()
def move(client,uids,target):
 if 'MOVE' in client.capabilities: status,_=client.uid('move',uids,imap_mailbox_arg(target))
 else:
  status,_=client.uid('copy',uids,imap_mailbox_arg(target))
  if status=='OK': expunge(client,uids)
 if status!='OK': raise RefusedRequest('Folder not found')
def addresses(value,label):
 if value in (None,''): return []
 if not isinstance(value,str) or len(value)>10000 or any(ch in value for ch in '\r\n\0'): raise RefusedRequest('Invalid '+label)
 found=[]
 typed=','.join(piece for piece in value.replace(';',',').split(',') if piece.strip())
 # Text that is not an address comes back empty: it is refused, never skipped.
 for name,address in getaddresses([typed]) if typed else []:
  if not _ADDRESS.fullmatch(address): raise RefusedRequest('Invalid '+label+': '+(address or name or typed)[:100])
  if address.lower() not in (x.lower() for x in found): found.append(address)
 return found
def summaries(client,uids):
 if not uids: return []
 status,rows=client.uid('fetch',b','.join(uids),'(UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO CC SUBJECT DATE MESSAGE-ID)])')
 if status!='OK': raise RuntimeError()
 out={}
 for row in rows or []:
  if not isinstance(row,tuple): continue
  match=re.search(rb'\bUID (\d+)',row[0])
  if not match: continue
  header=email.message_from_bytes(row[1],policy=policy.default)
  out[match.group(1)]={'id':match.group(1).decode(),'from':str(header.get('From','')),'to':str(header.get('To','')),'subject':str(header.get('Subject','')),
   'date':str(header.get('Date','')),'messageId':str(header.get('Message-ID','')),'seen':b'\\Seen' in row[0]}
 return [out[uid] for uid in uids if uid in out]
def list_messages(client,r):
 validity=select(client,r.get('folder','INBOX'))
 query=r.get('search')
 if query is not None and (not isinstance(query,str) or len(query)>200 or any(ch in query for ch in '\r\n\0')): raise RefusedRequest('Invalid search')
 before=uid_text(r['before'],'Invalid page') if r.get('before') not in (None,'') else None
 if query and query.strip():
  client.sock.settimeout(35)
  client.literal=query.strip().encode('utf8')
  status,ids=client.uid('search','CHARSET','UTF-8','TEXT')
 else: status,ids=client.uid('search',None,'ALL')
 if status!='OK': raise RuntimeError()
 found=sorted((ids[0] or b'').split(),key=int)
 total=len(found)
 if before: found=[uid for uid in found if int(uid)<int(before)]
 return {'messages':summaries(client,found[-PAGE:][::-1]),'more':len(found)>PAGE,'total':total,'uidValidity':validity}
def read_message(client,uid,validity):
 status,rows=client.uid('fetch',uid,'(FLAGS BODY.PEEK[])')
 raw=next((x[1] for x in rows or [] if isinstance(x,tuple)),None)
 if status!='OK' or not raw or len(raw)>MAX: raise RefusedRequest('Message unavailable')
 msg=email.message_from_bytes(raw,policy=policy.default)
 plain=[];pages=[];attachments=[];pictures={}
 for part in msg.walk():
  if part.is_multipart(): continue
  kind,filename,cid=part.get_content_type(),part.get_filename(),str(part.get('Content-ID','')).strip().strip('<>')
  if filename or part.get_content_disposition()=='attachment' or kind not in ('text/plain','text/html'):
   data=part.get_payload(decode=True) or b''
   if len(data)>MAX_FILES: continue
   encoded=base64.b64encode(data).decode()
   if cid and kind in ('image/png','image/jpeg','image/gif','image/webp'): pictures[cid]='data:'+kind+';base64,'+encoded
   if filename or not cid: attachments.append({'name':(filename or 'attachment')[:180],'type':kind,'data':encoded})
  else:
   try: text=part.get_content()
   except (LookupError,UnicodeError): text=(part.get_payload(decode=True) or b'').decode('utf8','replace')
   if kind=='text/plain': plain.append(text)
   else: pages.append(text)
 page=''.join(pages)
 text='\n'.join(plain)
 if not text and page:
  parser=PlainHTML();parser.feed(page);text=''.join(parser.text)
 # Pictures sent inside the message replace their cid: links.
 for cid,data in pictures.items(): page=page.replace('cid:'+html.escape(cid),data).replace('cid:'+cid,data)
 if len(page)>8*1024*1024: page=''
 return {'id':uid,'from':str(msg.get('From','')),'to':str(msg.get('To','')),'cc':str(msg.get('Cc','')),'bcc':str(msg.get('Bcc','')),'replyTo':str(msg.get('Reply-To','')),
  'subject':str(msg.get('Subject','')),'date':str(msg.get('Date','')),'body':text,'html':page,'messageId':str(msg.get('Message-ID','')),
  'references':str(msg.get('References','')),'uidValidity':validity,'attachments':attachments}
def thread_id(value):
 """Message-IDs of the mail being answered; anything else is dropped."""
 return ' '.join(re.findall(r'<[!-;=?-~]{1,250}>',value)[-20:]) if isinstance(value,str) and len(value)<=20000 else ''
def build_message(user,r,action):
 subject,body=r.get('subject') or '',r.get('body') or ''
 if not isinstance(subject,str) or not isinstance(body,str) or len(subject)>500 or len(body)>2*1024*1024 or any(ch in subject for ch in '\r\n\0'): raise RefusedRequest('Invalid message')
 people={}
 for key in ('to','cc','bcc'):
  try: people[key]=addresses(r.get(key),'recipient')
  except RefusedRequest:
   # A draft may hold an address that is still being typed.
   if action=='send' or not isinstance(r.get(key),str): raise
   people[key]=[]
   for piece in re.split('[,;]',r[key]):
    try: people[key]+=addresses(piece,'recipient')
    except RefusedRequest: pass
 if action=='send' and not any(people.values()): raise RefusedRequest('Invalid recipient')
 if sum(map(len,people.values()))>MAX_RECIPIENTS: raise RefusedRequest('Too many recipients: the limit is '+str(MAX_RECIPIENTS))
 msg=EmailMessage();msg['From']=user
 for key,header in (('to','To'),('cc','Cc'),('bcc','Bcc')):
  if people[key]: msg[header]=', '.join(people[key])
 msg['Subject']=subject;msg['Date']=format_datetime(datetime.now(timezone.utc))
 msg['Message-ID']=make_msgid(domain=user.rsplit('@',1)[-1])
 answered=thread_id(r.get('inReplyTo'))
 if answered:
  msg['In-Reply-To']=answered.split()[-1]
  msg['References']=thread_id((r.get('references') or '')+' '+answered) if isinstance(r.get('references') or '',str) else answered
 msg.set_content(body)
 total=0
 for item in r.get('attachments') or []:
  if not isinstance(item,dict): raise RefusedRequest('Invalid attachment')
  try: data=base64.b64decode(item.get('data',''),validate=True)
  except (ValueError,TypeError): raise RefusedRequest('Invalid attachment') from None
  total+=len(data)
  if total>MAX_FILES: raise RefusedRequest('Attachments too large')
  mime=item.get('type') or 'application/octet-stream'
  if not isinstance(mime,str) or not re.fullmatch(r'[A-Za-z0-9.+-]{1,80}/[A-Za-z0-9.+-]{1,80}',mime): raise RefusedRequest('Invalid attachment type')
  major,minor=mime.split('/')
  # A forwarded mail or a multipart type cannot be stored as plain file bytes.
  if major in ('message','multipart'): major,minor='application','octet-stream'
  msg.add_attachment(data,maintype=major,subtype=minor,filename=str(item.get('name','attachment')).replace('\r','').replace('\n','')[:180])
 return msg
def store(client,use,fallback,flags,msg):
 status,_=client.append(imap_mailbox_arg(special_folder(client,use,fallback)),flags,imaplib.Time2Internaldate(time.time()),msg.as_bytes())
 if status!='OK': raise RuntimeError()
def remove_draft(client,r):
 """The draft that was reopened is replaced by its new version, or gone once sent."""
 if r.get('draftUid') in (None,''): return
 uid=uid_text(r['draftUid'])
 try:
  validity=select(client,special_folder(client,'drafts','Drafts'),False)
  if str(r.get('draftValidity') or '')==validity: expunge(client,uid)
 except (imaplib.IMAP4.error,RuntimeError,RefusedRequest): pass
def work(r):
 user,password=r.get('username'),r.get('password')
 if not isinstance(user,str) or not isinstance(password,str) or not user or not password or len(user)>254 or len(password)>2048: raise ValueError('Mailbox credentials required')
 if any(x in user for x in '\r\n\0'): raise ValueError('Invalid mailbox address')
 action=r.get('action')
 if action not in ACTIONS: raise ValueError('Unknown mail operation')
 client=open_imap()
 try:
  client.login(user,password)
  if action=='login': return {'email':user}
  if action=='folders':
   status,rows=client.list()
   if status!='OK': raise RuntimeError()
   return {'folders':parse_imap_folders(rows)}
  folder=r.get('folder','INBOX')
  if action=='messages': return list_messages(client,r)
  if action=='message':
   validity=select(client,folder)
   return read_message(client,uid_text(r.get('uid')),validity)
  if action=='mark_read':
   select(client,folder,False)
   status,_=client.uid('store',uid_text(r.get('uid')),'+FLAGS','(\\Seen)')
   if status!='OK': raise RuntimeError()
   return {'ok':True}
  if action in ('delete','move'):
   uids=uid_list(r)
   trash=special_folder(client,'trash','Trash')
   target=trash if action=='delete' else folder_name(r.get('target'))
   select(client,folder,False)
   if action=='delete' and folder==trash: expunge(client,uids);return {'ok':True,'permanent':True}
   if target!=folder: move(client,uids,target)
   return {'ok':True,'permanent':False}
  msg=build_message(user,r,action)
  if action=='draft':
   store(client,'drafts','Drafts','\\Draft \\Seen',msg)
   remove_draft(client,r)
   return {'ok':True,'messageId':str(msg['Message-ID'])}
  try:
   with open_smtp() as smtp:
    # Bcc people get the mail, but their addresses are not in what is sent.
    smtp.login(user,password);refused=smtp.send_message(msg)
  except Exception as exc:
   # IMAP authentication already passed; do not treat SMTP rejection as
   # invalid Basic credentials or disclose provider error details.
   raise MailDeliveryError() from exc
  saved=True
  try: store(client,'sent','Sent','\\Seen',msg)
  except (imaplib.IMAP4.error,RuntimeError): saved=False
  remove_draft(client,r)
  return {'ok':True,'messageId':str(msg['Message-ID']),'refused':sorted(refused or {}),'saved':saved}
 finally:
  try: client.logout()
  except Exception: pass
def main():
 try:
  raw=sys.stdin.buffer.read(MAX+1)
  if len(raw)>MAX: raise ValueError('Request too large')
  print(json.dumps({'ok':True,'result':work(json.loads(raw))}))
 except MailDeliveryError: print(json.dumps({'ok':False,'error':'Mail delivery failed','mailAuthenticated':True}))
 except RefusedRequest as err: print(json.dumps({'ok':False,'error':str(err),'mailAuthenticated':True,'invalid':True}))
 except ValueError as err: print(json.dumps({'ok':False,'error':str(err)}))
 except Exception: print(json.dumps({'ok':False,'error':'Mailbox request failed'}))
if __name__=='__main__': main()
