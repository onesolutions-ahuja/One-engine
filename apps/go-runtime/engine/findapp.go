package engine

import (
	"html"
	"net/http"
	"strings"
)

// findAppPage answers /<app>_go/ when the browser does not say which company it is for (the address
// was typed or bookmarked), or when that company has no such app here. It asks the platform with
// the person's own sign-in, remembers the company and opens the app. The page holds no data.
const findAppPage = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>__APP__</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:16px system-ui,sans-serif;background:#f4f7fc;color:#1f2a37;text-align:center}a{color:#1d4ed8}</style></head>
<body data-app="__APP__"><p id="say" role="status">Opening…</p><script>
(function(){
 var app=document.body.dataset.app,say=document.getElementById('say'),tries=0,shown=null;
 function tell(text,link,href){say.textContent=text+' ';if(link){var a=document.createElement('a');a.href=href;a.textContent=link;say.appendChild(a);}}
 function refresh(){return fetch('/api/auth/refresh',{method:'POST',credentials:'include'});}
 function has(){return document.cookie.split('; ').filter(function(c){return c.indexOf('go_tenant=')===0;}).map(function(c){return decodeURIComponent(c.slice(10));})[0];}
 function again(){ // Published a moment ago: this server reads it within seconds.
  if(++tries>15)return tell(app+' is published but did not start.','Open App Studio','/une/setup/app-manager');
  say.textContent='Starting '+app+'…';
  setTimeout(function(){fetch(location.href,{cache:'no-store',credentials:'include'}).then(function(r){r.ok?location.reload():again();},again);},2000);
 }
 (navigator.locks?navigator.locks.request('metadrive-auth-refresh',refresh):refresh()).then(function(answer){
  if(answer.status===401){try{sessionStorage.setItem('md_open_go',app);}catch(e){}location.replace('/login/');return null;}
  if(!answer.ok)throw new Error('sign-in '+answer.status);
  return answer.json().then(function(session){return fetch('/api/go-publish/apps',{credentials:'include',headers:{Authorization:'Bearer '+session.access_token}});})
   .then(function(list){if(!list.ok)throw new Error('apps '+list.status);return list.json();})
   .then(function(body){
    var found=(body.apps||[]).filter(function(item){return item.apiName.toLowerCase()===app.toLowerCase();})[0];
    if(!found)return tell(app+' is not live in your company yet.','Install it or publish it','/une/setup/app-exchange');
    var known=has()===found.tenantId;
    document.cookie='go_tenant='+encodeURIComponent(found.tenantId)+'; path=/; SameSite=Lax'+(location.protocol==='https:'?'; Secure':'');
    if(known)again();else fetch(location.href,{cache:'no-store',credentials:'include'}).then(function(r){r.ok?location.reload():again();},again);
   });
 }).catch(function(){tell(app+' could not be opened.','Try again',location.href);});
})();
</script></body></html>`

func serveFindApp(writer http.ResponseWriter, request *http.Request, app string, path string) {
	// Only the app's address itself: a missing file of an app stays a plain 404.
	if request.Method != http.MethodGet || strings.Contains(path[strings.LastIndex(path, "/")+1:], ".") {
		http.NotFound(writer, request)
		return
	}
	writer.Header().Set("Content-Type", "text/html; charset=utf-8")
	writer.Header().Set("Cache-Control", "no-store")
	writer.Header().Set("X-Content-Type-Options", "nosniff")
	writer.WriteHeader(http.StatusNotFound)
	_, _ = writer.Write([]byte(strings.ReplaceAll(findAppPage, "__APP__", html.EscapeString(app))))
}
