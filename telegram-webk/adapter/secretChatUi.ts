import {Capacitor} from '@capacitor/core';
import {setSensitiveSurfaceProtection} from './deviceSecurity';
import {hoviyatSupabase} from './supabaseClient';
import {
  checkSecretChatPeerTrust,
  clearSecretChatKeyCache,
  deleteSecretChat,
  findSecretChatPeer,
  getMySecretChatUserId,
  listMySecretChats,
  openSecretChatByPeer,
  sendSecretChatText,
  trustSecretChatPeerKey,
  watchMySecretChats,
  watchSecretMessages,
  type SecretChatConversation,
  type SecretChatListItem,
  type SecretChatPeer,
  type SecretMessage
} from './secretChatManager';

type ActiveSecretChat={
  chat:SecretChatConversation;
  peer:SecretChatPeer;
  sharedSecret:Uint8Array;
  fingerprint:string;
  stopMessages:(()=>void)|null;
};
let activeRoot:HTMLDivElement|null=null;
let activeChat:ActiveSecretChat|null=null;
let stopChatList:(()=>void)|null=null;
let priorBodyOverflow='';
let sensitiveSurfaceActive=false;

// A sensitive overlay must not survive sign-out or an account switch.
hoviyatSupabase.auth.onAuthStateChange((_event,session)=>{
  if(!session?.user&&activeRoot) void closeCenter();
});

const styles=`
.hoviyat-secret-overlay{position:fixed;inset:0;z-index:2147483646;background:rgba(9,12,18,.74);backdrop-filter:blur(16px);display:flex;align-items:center;justify-content:center;padding:0;direction:rtl;color:#f7f8fb;font-family:inherit}
.hoviyat-secret-dialog{width:min(980px,100%);height:min(820px,100dvh);max-height:100dvh;background:#171a21;border:1px solid rgba(255,255,255,.12);border-radius:22px;box-shadow:0 24px 80px #0009;display:flex;flex-direction:column;overflow:hidden}
.hoviyat-secret-head{display:flex;align-items:center;gap:12px;padding:16px 18px;border-bottom:1px solid #ffffff18;background:#1f232c}
.hoviyat-secret-title{font-size:17px;font-weight:800;flex:1}
.hoviyat-secret-sub{font-size:11px;color:#aab1bf;margin-top:3px}
.hoviyat-secret-close,.hoviyat-secret-back{border:0;border-radius:12px;padding:10px 13px;background:#303643;color:#fff;font-size:13px}
.hoviyat-secret-body{display:grid;grid-template-columns:minmax(240px,320px) 1fr;min-height:0;flex:1}
.hoviyat-secret-side{padding:14px;border-left:1px solid #ffffff15;display:flex;flex-direction:column;gap:12px;min-height:0}
.hoviyat-secret-search{display:flex;gap:7px}
.hoviyat-secret-search input,.hoviyat-secret-compose input,.hoviyat-secret-verify input{min-width:0;flex:1;border:1px solid #414958;border-radius:12px;background:#222733;color:#fff;padding:11px 12px;font:inherit;outline:none}
.hoviyat-secret-button{border:0;border-radius:12px;padding:10px 13px;background:#f47721;color:#fff;font-weight:700;font:inherit;cursor:pointer}
.hoviyat-secret-button:disabled{opacity:.5;cursor:default}
.hoviyat-secret-list{overflow:auto;display:flex;flex-direction:column;gap:7px}
.hoviyat-secret-list-item{border:1px solid #ffffff13;background:#222733;border-radius:13px;padding:12px;text-align:right;color:#fff;cursor:pointer}
.hoviyat-secret-list-item strong{display:block;font-size:13px}
.hoviyat-secret-list-item small{display:block;color:#aab1bf;margin-top:4px;direction:ltr;text-align:right}
.hoviyat-secret-detail{display:flex;flex-direction:column;min-width:0;min-height:0}
.hoviyat-secret-empty{margin:auto;padding:28px;text-align:center;color:#aab1bf;line-height:1.9}
.hoviyat-secret-warning{margin:12px;padding:10px 12px;border:1px solid #9a6b27;background:#4d351d55;color:#ffdca8;border-radius:12px;font-size:12px;line-height:1.8}
.hoviyat-secret-error{margin:8px 0;color:#ff9b9b;font-size:12px;line-height:1.7;overflow-wrap:anywhere}
.hoviyat-secret-chat-head{padding:12px 16px;border-bottom:1px solid #ffffff16;display:flex;align-items:center;gap:10px}
.hoviyat-secret-chat-head strong{font-size:14px;flex:1}
.hoviyat-secret-chat-head small{font-size:11px;color:#abb3c0}
.hoviyat-secret-verify{margin:auto;max-width:560px;padding:24px;display:flex;flex-direction:column;gap:12px;line-height:1.8}
.hoviyat-secret-fingerprint{background:#242b36;border:1px solid #596273;border-radius:12px;padding:14px;direction:ltr;text-align:center;letter-spacing:1.2px;font:700 14px/2 ui-monospace,monospace;overflow-wrap:anywhere;user-select:text}
.hoviyat-secret-messages{padding:14px 16px;flex:1;overflow:auto;display:flex;flex-direction:column;gap:8px}
.hoviyat-secret-message{max-width:min(82%,540px);padding:10px 12px;border-radius:15px;background:#2c3441;color:#f6f7fa;align-self:flex-start;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7}
.hoviyat-secret-message.mine{align-self:flex-end;background:#7a3d1c}
.hoviyat-secret-message time{display:block;text-align:left;color:#c5cbd6;font-size:10px;margin-top:5px}
.hoviyat-secret-compose{display:flex;gap:8px;padding:12px;border-top:1px solid #ffffff16}
.hoviyat-secret-muted{font-size:11px;color:#adb6c4;line-height:1.8}
@media(max-width:680px){.hoviyat-secret-overlay{padding:0}.hoviyat-secret-dialog{border-radius:0;height:100dvh;width:100%;max-height:100dvh}.hoviyat-secret-body{grid-template-columns:1fr;grid-template-rows:minmax(180px,34%) 1fr}.hoviyat-secret-side{border-left:0;border-bottom:1px solid #ffffff15;min-height:0}.hoviyat-secret-list{display:grid;grid-template-columns:1fr 1fr}.hoviyat-secret-list-item{min-width:0}.hoviyat-secret-message{max-width:90%}}
`;

function element<K extends keyof HTMLElementTagNameMap>(tag:K,className='',text=''):HTMLElementTagNameMap[K] {
  const node=document.createElement(tag);
  if(className) node.className=className;
  if(text) node.textContent=text;
  return node;
}
function button(text:string,className='hoviyat-secret-button'):HTMLButtonElement {
  const node=element('button',className,text);
  node.type='button';
  return node;
}
function normalizeFingerprint(value:string):string {
  return String(value||'').replace(/[^0-9a-f]/gi,'').toUpperCase();
}
function formatTime(value:string):string {
  const date=new Date(value);
  if(Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit'}).format(date);
}
function showError(container:HTMLElement,message:unknown):void {
  const node=element('p','hoviyat-secret-error',message instanceof Error?message.message:String(message||'خطای نامشخص'));
  container.append(node);
}
function makeMessageRow(message:SecretMessage,myUid:string):HTMLElement {
  const row=element('article','hoviyat-secret-message'+(message.senderId===myUid?' mine':''));
  row.textContent=message.body;
  const time=element('time','',formatTime(message.createdAt));
  row.append(time);
  if(message.broken) row.title='این پیام با کلید فعلی قابل رمزگشایی نیست.';
  return row;
}

function stopActiveChat():void {
  activeChat?.stopMessages?.();
  // The cache returns this same Uint8Array instance. Zero it before releasing
  // the overlay so the in-memory shared secret does not linger after close.
  activeChat?.sharedSecret.fill(0);
  activeChat=null;
  clearSecretChatKeyCache();
}
async function closeCenter():Promise<void> {
  if(stopChatList){stopChatList();stopChatList=null;}
  stopActiveChat();
  activeRoot?.remove();
  activeRoot=null;
  document.body.style.overflow=priorBodyOverflow;
  if(sensitiveSurfaceActive) {
    sensitiveSurfaceActive=false;
    try { await setSensitiveSurfaceProtection('hoviyat-secret-chat-center',false); }
    catch(error) { console.warn('[HOVIYAT] Secret Chat protection release failed:',error); }
  }
}

export async function openHoviyatSecretChatCenter():Promise<void> {
  if(activeRoot){activeRoot.focus();return;}
  const protection=await setSensitiveSurfaceProtection('hoviyat-secret-chat-center',true);
  sensitiveSurfaceActive=true;
  if(Capacitor.getPlatform()==='android'&&!protection.nativeProtected) {
    await closeCenter();
    throw new Error('محافظت بومی از صفحه فعال نشد؛ برای جلوگیری از نمایش پیام‌های مخفی، گفتگو باز نشد.');
  }

  const root=element('div','hoviyat-secret-overlay');
  root.id='hoviyat-secret-chat-center';
  root.tabIndex=-1;
  root.setAttribute('role','dialog');
  root.setAttribute('aria-modal','true');
  root.setAttribute('aria-label','گفتگوهای مخفی هویت');
  const style=element('style');
  style.textContent=styles;
  document.head.append(style);
  root.append(style);

  const dialog=element('section','hoviyat-secret-dialog');
  const header=element('header','hoviyat-secret-head');
  const titleWrap=element('div');
  titleWrap.append(element('div','hoviyat-secret-title','گفتگوهای مخفی هویت'));
  titleWrap.append(element('div','hoviyat-secret-sub','رمزنگاری سرتاسری آزمایشی · فقط متن · بدون Double Ratchet'));
  const close=button('بستن','hoviyat-secret-close');
  close.addEventListener('click',()=>void closeCenter());
  header.append(titleWrap,close);

  const body=element('div','hoviyat-secret-body');
  const side=element('aside','hoviyat-secret-side');
  const searchForm=element('form','hoviyat-secret-search');
  const usernameInput=element('input');
  usernameInput.type='text';
  usernameInput.autocomplete='off';
  usernameInput.spellcheck=false;
  usernameInput.placeholder='نام کاربری هویت، مثل @sadra';
  usernameInput.setAttribute('aria-label','نام کاربری هویت مخاطب؛ شماره تلفن لازم نیست');
  const findButton=button('شروع');
  findButton.type='submit';
  searchForm.append(usernameInput,findButton);
  const listInfo=element('p','hoviyat-secret-muted','برای شروع، نام کاربری هویت مخاطب را وارد کن؛ شماره تلفن لازم نیست. هر دو نفر باید یک‌بار این بخش را فعال کرده باشند.');
  const list=element('div','hoviyat-secret-list');
  side.append(searchForm,listInfo,list);

  const detail=element('main','hoviyat-secret-detail');
  const detailEmpty=element('div','hoviyat-secret-empty','یک گفتگوی مخفی را باز کن یا با نام کاربری دقیق، گفتگوی تازه‌ای بساز.\n\nپیام‌ها فقط متن هستند و پس از ۴ ساعت بی‌فعالیتی از سرور حذف می‌شوند.');
  detail.append(detailEmpty);
  body.append(side,detail);
  dialog.append(header,body);
  root.append(dialog);
  priorBodyOverflow=document.body.style.overflow;
  document.body.style.overflow='hidden';
  document.body.append(root);
  activeRoot=root;
  root.focus();

  const renderList=(items:SecretChatListItem[])=>{
    list.replaceChildren();
    if(!items.length) {
      list.append(element('p','hoviyat-secret-muted','هنوز گفتگوی مخفی ثبت نشده است.'));
      return;
    }
    for(const item of items) {
      const row=button('','hoviyat-secret-list-item');
      const name=element('strong','',item.peerDisplayName||item.peerUsername||'کاربر');
      const handle=element('small','',item.peerUsername?'@'+item.peerUsername:'نام کاربری ثبت نشده');
      const recent=element('small','',item.lastMessageAt?formatTime(item.lastMessageAt):'بدون پیام');
      row.append(name,handle,recent);
      row.disabled=!item.peerUsername;
      row.addEventListener('click',()=>void openByListItem(item));
      list.append(row);
    }
  };

  const showListError=(error:unknown)=>{
    list.replaceChildren();
    showError(list,error);
  };
  stopChatList=watchMySecretChats(renderList,showListError);

  async function attachMessages(chatId:string,sharedSecret:Uint8Array):Promise<void> {
    const uid=await getMySecretChatUserId();
    const messages=element('div','hoviyat-secret-messages');
    const composer=element('form','hoviyat-secret-compose');
    const input=element('input');
    input.type='text';
    input.maxLength=2000;
    input.autocomplete='off';
    input.placeholder='پیام مخفی…';
    const send=button('ارسال');
    send.type='submit';
    composer.append(input,send);
    detail.replaceChildren(messages,composer);
    activeChat!.stopMessages=watchSecretMessages(chatId,sharedSecret,rows=>{
      messages.replaceChildren();
      for(const row of rows) messages.append(makeMessageRow(row,uid));
      messages.scrollTop=messages.scrollHeight;
    },error=>showError(detail,error));
    composer.addEventListener('submit',async event=>{
      event.preventDefault();
      const value=input.value;
      if(!value.trim()||!activeChat) return;
      send.disabled=true;
      try {
        await sendSecretChatText(chatId,sharedSecret,activeChat.peer,value);
        input.value='';
      } catch(error) {
        showError(detail,error);
      } finally { send.disabled=false; }
    });
  }

  async function openConversation(peer:SecretChatPeer):Promise<void> {
    stopActiveChat();
    detail.replaceChildren(element('p','hoviyat-secret-empty','در حال آماده‌سازی گفتگوی رمزنگاری‌شده…'));
    const {chat,sharedSecret}=await openSecretChatByPeer(peer);
    const uid=await getMySecretChatUserId();
    const trust=await checkSecretChatPeerTrust(uid,peer);
    const current:ActiveSecretChat={chat,peer,sharedSecret,fingerprint:trust.fingerprint,stopMessages:null};
    activeChat=current;

    const chatHeader=element('div','hoviyat-secret-chat-head');
    const back=button('بازگشت','hoviyat-secret-back');
    back.addEventListener('click',()=>{stopActiveChat();detail.replaceChildren(detailEmpty);});
    const peerTitle=element('strong','',peer.displayName||'کاربر');
    const cryptoNote=element('small','', 'E2E v3 · بدون Double Ratchet');
    const remove=button('حذف','hoviyat-secret-back');
    remove.addEventListener('click',async()=>{
      if(!window.confirm('این گفتگوی مخفی و پیام‌های رمزشدهٔ وابسته حذف شوند؟')) return;
      remove.disabled=true;
      try {
        await deleteSecretChat(chat.id);
        stopActiveChat();
        detail.replaceChildren(detailEmpty);
        void listMySecretChats().then(renderList).catch(showListError);
      } catch(error) { showError(detail,error);remove.disabled=false; }
    });
    chatHeader.append(back,peerTitle,cryptoNote,remove);

    if(!trust.trusted) {
      const verification=element('section','hoviyat-secret-verify');
      const warning=trust.changed
        ? 'کلید این مخاطب نسبت به اتصال قبلی تغییر کرده است. قبل از ادامه، اثرانگشت تازه را از یک کانال مستقل و قابل اعتماد تطبیق بده.'
        : 'این اولین اتصال شماست. اثرانگشت زیر را حضوری یا از مسیر مستقل با مخاطب تطبیق بده؛ صرفاً به نمایش همین صفحه اعتماد نکن.';
      verification.append(element('p','',warning));
      if(trust.previous) {
        verification.append(element('p','hoviyat-secret-muted','اثر انگشت قبلی: '+trust.previous));
      }
      verification.append(element('strong','', 'اثر انگشت کلید مخاطب'));
      verification.append(element('div','hoviyat-secret-fingerprint',trust.fingerprint));
      const instruction=element('p','hoviyat-secret-muted','اثر انگشت را از مخاطب بگیر و دقیقاً وارد کن. این تأیید فقط روی همین حساب و همین مرورگر/دستگاه ذخیره می‌شود.');
      const form=element('form','hoviyat-secret-verify');
      const entered=element('input');
      entered.type='text';
      entered.autocomplete='off';
      entered.spellcheck=false;
      entered.placeholder='اثر انگشت کامل را وارد کن';
      const verify=button('تأیید کلید');
      verify.type='submit';
      form.append(instruction,entered,verify);
      form.addEventListener('submit',async event=>{
        event.preventDefault();
        verify.disabled=true;
        try {
          if(normalizeFingerprint(entered.value)!==normalizeFingerprint(trust.fingerprint)) {
            throw new Error('اثر انگشت واردشده با کلید فعلی مطابقت ندارد.');
          }
          await trustSecretChatPeerKey(uid,peer,trust.fingerprint);
          await attachMessages(chat.id,sharedSecret);
          detail.prepend(chatHeader);
        } catch(error) {
          showError(form,error);
        } finally {verify.disabled=false;}
      });
      verification.append(form);
      detail.replaceChildren(chatHeader,verification);
      return;
    }
    detail.replaceChildren(chatHeader);
    await attachMessages(chat.id,sharedSecret);
    detail.prepend(chatHeader);
  }

  async function openByListItem(item:SecretChatListItem):Promise<void> {
    try {
      if(!item.peerUsername) throw new Error('برای بازکردن دوبارهٔ این گفتگو، مخاطب باید نام کاربری هویت داشته باشد.');
      const peer=await findSecretChatPeer(item.peerUsername);
      if(peer.id!==item.peerId) throw new Error('شناسهٔ مخاطب تغییر کرده است؛ برای امنیت گفتگو ادامه داده نشد.');
      await openConversation(peer);
    } catch(error) {
      detail.replaceChildren();
      showError(detail,error);
    }
  }

  searchForm.addEventListener('submit',async event=>{
    event.preventDefault();
    const username=usernameInput.value.trim();
    if(!username) return;
    findButton.disabled=true;
    try {
      const peer=await findSecretChatPeer(username);
      await openConversation(peer);
      usernameInput.value='';
    } catch(error) {
      showError(side,error);
    } finally {findButton.disabled=false;}
  });
}
