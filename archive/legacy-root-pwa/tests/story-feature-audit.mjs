import fs from 'node:fs';
import path from 'node:path';

const read = file => fs.readFileSync(path.join(process.cwd(),file),'utf8');
const index = read('index.html');
const app = read('js/app.js');
const stories = read('js/stories.js');
const css = read('css/hoviyat-2026-glass.css');
const admin = read('admin-panel/src/main.js');

for (const id of ['storiesHolder','storyComposerModal','storyViewerModal','storyPeopleModal','notificationsModal']) {
  if (!index.includes(`id="${id}"`)) throw new Error(`missing ${id}`);
}
if (!app.includes('initStories()') || !app.includes('loadNotifications(')) throw new Error('stories or notification boot path is not connected');
if (!app.includes('startOutgoingCall(false)') || !app.includes('startOutgoingCall(true)')) throw new Error('call actions are not wired');
if (app.includes('در حال تکمیل و توسعه این بخش هستیم')) throw new Error('misleading profile action placeholder remains');
if (!stories.includes("from('story_reactions')") || !stories.includes("from('story_replies')") || !stories.includes("from('story_views')")) throw new Error('story data paths missing');
if (!stories.includes('paid_post_refund') || !stories.includes('admin_gift_grant')) throw new Error('economy notification types missing');
if (!css.includes('#appShell #view-secretchat .chat-ai-panel') || !css.includes('#appShell #view-chat,#appShell #view-secretchat{display:flex')) throw new Error('scroll/secret layout guard missing');
if (!admin.includes('admin_update_report') || !admin.includes('admin_suspend_user') || !admin.includes('admin_deactivate_paid_post')) throw new Error('management RPCs missing from admin panel');
console.log('STORY / NOTIFICATION / ADMIN FEATURE AUDIT PASS');
