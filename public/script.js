const LANGS="English Bengali Arabic Hindi Urdu Spanish French German Portuguese Chinese Japanese Korean Russian Turkish Indonesian Malay Thai Vietnamese Italian Dutch Persian Swahili Tamil Telugu Marathi Gujarati Punjabi Kannada Malayalam Odia Assamese Nepali Sinhala Myanmar Khmer Lao Filipino Javanese Sundanese Hausa Yoruba Igbo Amharic Somali Zulu Xhosa Afrikaans Polish Ukrainian Romanian Greek Czech Slovak Hungarian Bulgarian Serbian Croatian Bosnian Slovenian Macedonian Albanian Lithuanian Latvian Estonian Finnish Swedish Norwegian Danish Icelandic Irish Welsh Catalan Basque Galician Hebrew Pashto Kurdish Azerbaijani Kazakh Uzbek Turkmen Kyrgyz Tajik Mongolian Tibetan Dzongkha Maori Hawaiian Samoan Haitian Quechua Guarani Esperanto Latin Sanskrit Yiddish Armenian Georgian Belarusian Maltese".split(" ");
const RTL=["Arabic","Urdu","Persian","Hebrew","Pashto","Kurdish","Yiddish"];
const $=id=>document.getElementById(id);
LANGS.forEach(l=>{const o=document.createElement('option');o.textContent=l;$('lang').appendChild(o);});
$('lang').value=localStorage.getItem('oh-lang')||'English';
function dir(){document.documentElement.dir=RTL.includes($('lang').value)?'rtl':'ltr';localStorage.setItem('oh-lang',$('lang').value);}
$('lang').onchange=dir;dir();
if(localStorage.getItem('oh-theme')==='light')document.body.classList.add('light');
function themeIcon(){$('theme').textContent=document.body.classList.contains('light')?'🌙':'☀';}
themeIcon();
$('theme').onclick=()=>{document.body.classList.toggle('light');localStorage.setItem('oh-theme',document.body.classList.contains('light')?'light':'dark');themeIcon();};
const SUGGEST=[
  {icon:'⚡',title:'My phone is slow',desc:'Speed up your device, step by step',prompt:'My phone is running slowly.'},
  {icon:'🌐',title:'Fix my internet',desc:'Wi-Fi and connection help',prompt:'How can I fix my internet?'},
  {icon:'🛡',title:'Protect my account',desc:'Stay safe from hackers',prompt:'How can I protect my account?'},
  {icon:'</>',title:'Teach me coding',desc:'Learn programming from zero',prompt:'Teach me coding.'},
  {icon:'✦',title:'Build a website',desc:'Create your first site',prompt:'How can I build a website?'},
  {icon:'💡',title:'Computer problems',desc:'Fix PC issues the easy way',prompt:'How can I solve computer problems?'}
];
SUGGEST.forEach(s=>{
  const b=document.createElement('button');b.type='button';b.className='card';b.title=s.prompt;
  const arrow=document.createElement('span');arrow.className='arrow';arrow.textContent='↗';b.appendChild(arrow);
  const ic=document.createElement('span');ic.className='card-icon';ic.textContent=s.icon;b.appendChild(ic);
  const t=document.createElement('span');t.className='card-title';t.textContent=s.title;b.appendChild(t);
  const d=document.createElement('span');d.className='card-desc';d.textContent=s.desc;b.appendChild(d);
  b.onclick=()=>send(s.prompt);$('suggest').appendChild(b);
});
let history=JSON.parse(localStorage.getItem('oh-history')||'[]');
function save(){localStorage.setItem('oh-history',JSON.stringify(history.slice(-50)));}
function add(role,text,time){
  $('welcome').style.display='none';
  const d=document.createElement('div');d.className='msg '+(role==='user'?'user':'ai');
  const p=document.createElement('div');p.textContent=text;d.appendChild(p);
  const t=document.createElement('div');t.className='time';t.textContent=time||new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});d.appendChild(t);
  if(role==='ai'){const c=document.createElement('button');c.className='copy';c.textContent='⧉ Copy';c.onclick=()=>{navigator.clipboard.writeText(text);c.textContent='✓ Copied';};d.appendChild(c);}
  $('chat').appendChild(d);document.querySelector('main').scrollTop=1e9;return d;
}
history.forEach(h=>add(h.role,h.text,h.time));
$('newChat').onclick=()=>{history=[];save();$('chat').innerHTML='';$('welcome').style.display='block';document.querySelector('main').scrollTop=0;$('input').focus();};
async function send(text){
  text=(text||$('input').value).trim();if(!text)return;$('input').value='';
  $('input').style.height='auto';
  const time=new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
  add('user',text,time);history.push({role:'user',text,time});save();
  const wait=add('ai','',time);
  const bubble=wait.querySelector('div');
  bubble.innerHTML='<span class="typing"><i></i><i></i><i></i></span>';
  const main=document.querySelector('main');
  let reply='',scrollQueued=false;
  const render=()=>{
    bubble.textContent=reply;
    if(!scrollQueued){scrollQueued=true;requestAnimationFrame(()=>{main.scrollTop=1e9;scrollQueued=false;});}
  };
  try{
    // Only the last 6 messages go to the server: smaller request, faster reply.
    const r=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:text,language:$('lang').value,history:history.slice(0,-1).slice(-6)})});
    const type=r.headers.get('content-type')||'';
    if(type.includes('text/event-stream')&&r.body&&r.body.getReader){
      // Streaming: show each piece of the answer as soon as it arrives.
      const reader=r.body.getReader(),decoder=new TextDecoder();
      let buf='';
      for(;;){
        const{done,value}=await reader.read();
        if(done)break;
        buf+=decoder.decode(value,{stream:true});
        let idx;
        while((idx=buf.indexOf('\n'))>=0){
          const line=buf.slice(0,idx).trim();buf=buf.slice(idx+1);
          if(!line.startsWith('data:'))continue;
          let d;try{d=JSON.parse(line.slice(5).trim());}catch(e){continue;}
          if(d.delta){reply+=d.delta;render();}
          else if(d.error&&!reply){reply=d.error;render();}
        }
      }
    }else{
      const d=await r.json().catch(()=>({}));
      reply=d.reply||d.error||'Something went wrong. Please try again.';
      render();
    }
  }catch(e){
    if(!reply){reply='Network error. Check your internet and try again.';render();}
  }
  if(!reply){reply='Something went wrong. Please try again.';render();}
  const copy=wait.querySelector('.copy');
  if(copy)copy.onclick=()=>{navigator.clipboard.writeText(reply);copy.textContent='✓ Copied';};
  history.push({role:'ai',text:reply,time});save();
  main.scrollTop=1e9;
}
$('send').onclick=()=>send();
$('input').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send();}};
$('input').addEventListener('input',()=>{const i=$('input');i.style.height='auto';i.style.height=Math.min(i.scrollHeight,120)+'px';});
const plusBtn=$('plusBtn');if(plusBtn)plusBtn.onclick=()=>$('newChat').click();
document.querySelectorAll('.nav-item').forEach(n=>{
  n.onclick=()=>{
    document.querySelectorAll('.nav-item').forEach(x=>{x.classList.remove('active');x.removeAttribute('aria-current');});
    n.classList.add('active');n.setAttribute('aria-current','page');
    const main=document.querySelector('main'),view=n.dataset.nav;
    if(view==='home'||view==='explore'){if(!history.length)$('welcome').style.display='block';main.scrollTop=0;}
    else if(view==='chats'){main.scrollTop=1e9;$('input').focus();}
    else{$('input').focus();}
  };
});
