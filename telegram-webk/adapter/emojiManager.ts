import {readHoviyatState,dispatchHoviyatStateManager} from './stateStore';
import {getEmojiSkinToneBase,getEmojiSkinToneVariants} from '@helpers/emojiSkinTone';
import fixEmoji from '@lib/richTextProcessor/fixEmoji';
import rootScope from '@lib/rootScope';
import {HOVIYAT_EMOJI_CATALOG} from './emojiCatalog.generated';

type HoviyatEmoji={emoji:string;docId?:string|number};
type EmojiKind='native'|'custom';
type EmojiSkinTone=0|1|2|3|4|5;
type EmojiCatalogEntry={unified:string;short_names?:readonly string[];name?:string;category?:string};

const POPULAR_EMOJI=['😂','😘','❤️','😍','😊','😁','👍','☺️','😔','😄','😭','💋','😒','😳','😜','🙈','😉','😃','😢','😝','😱','😡','😏','😞','😅','😚','🙊','😌','😀','😋','😆','👌','😐','😕'];
const RECENT_MAX_LENGTH=32;
const PERSIAN_TERMS:Record<string,string[]>={
  'خنده':['laugh','grin','joy','smile'],'خندیدن':['laugh','grin','joy'],
  'گریه':['cry','sad','tear'],'غم':['sad','frown','disappointed'],'غمگین':['sad','frown'],
  'عشق':['love','heart'],'قلب':['heart','love'],'دوستت دارم':['love','heart'],
  'خوشحال':['happy','smile','grin'],'لبخند':['smile','smiling'],
  'عصبانی':['angry','rage','mad'],'گربه':['cat'],'سگ':['dog'],
  'آتش':['fire'],'گل':['flower','blossom'],'گل رز':['rose'],
  'موسیقی':['music'],'موزیک':['music'],'تاج':['crown'],'پول':['money','dollar'],
  'هدیه':['gift'],'غذا':['food'],'قهوه':['coffee'],'خورشید':['sun'],'ماه':['moon'],
  'باران':['rain'],'برف':['snow'],'ماشین':['car'],'هواپیما':['airplane'],
  'ورزش':['sport'],'توپ':['ball'],'پرچم':['flag'],'دست':['hand'],'سلام':['wave','hand'],
  'بوس':['kiss'],'بوسه':['kiss'],'آب':['water'],'کتاب':['book']
};

function glyphFromUnified(unified:string):string|undefined {
  try {
    const points=unified.split('-').filter(Boolean).map(part=>Number.parseInt(part,16));
    if(!points.length||points.some(point=>!Number.isInteger(point)||point<0||point>0x10ffff)) return undefined;
    return String.fromCodePoint(...points);
  } catch { return undefined; }
}

function normalizedText(value:string):string {
  return value.toLowerCase().replace(/[_-]+/g,' ').replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim();
}

function searchTerms(query:string):string[] {
  const normalized=normalizedText(query);
  if(!normalized) return [];
  const expanded=[normalized];
  for(const [persian,terms] of Object.entries(PERSIAN_TERMS)) {
    if(normalized.includes(persian)) expanded.push(...terms);
  }
  return [...new Set(expanded.flatMap(term=>term.split(' ')).filter(Boolean))];
}

function validEmoji(value:unknown):value is string {
  return typeof value==='string'&&value.length>0&&value.length<=32;
}

export class HoviyatEmojiManager {
  private catalog:(EmojiCatalogEntry & {glyph:string;searchText:string})[]|undefined;
  private catalogIndex():NonNullable<HoviyatEmojiManager['catalog']> {
    if(this.catalog) return this.catalog;
    const seen=new Set<string>();
    this.catalog=(HOVIYAT_EMOJI_CATALOG as readonly EmojiCatalogEntry[]).flatMap(entry=>{
      const glyph=glyphFromUnified(entry.unified);
      if(!glyph||seen.has(glyph)) return [];
      seen.add(glyph);
      const shortNames=(entry.short_names||[]).join(' ');
      const searchText=normalizedText([entry.name||'',shortNames,entry.category||''].join(' '));
      return [{...entry,glyph,searchText}];
    });
    return this.catalog;
  }

  async getRecentEmojis(type:EmojiKind='native'):Promise<string[]> {
    const state=readHoviyatState() as any;
    const key=type==='custom'?'recentCustomEmoji':'recentEmoji';
    const value=state?.[key];
    if(Array.isArray(value)) return value.filter((item:unknown)=>typeof item==='string'||typeof item==='number').map(String).slice(0,RECENT_MAX_LENGTH);
    const fallback=type==='native'?POPULAR_EMOJI:[];
    return fallback.slice();
  }

  async getEmojiVariants():Promise<Record<string,number>> {
    const variants=(readHoviyatState() as any)?.emojiVariants;
    return variants&&typeof variants==='object'&&!Array.isArray(variants)?{...variants}:{};
  }

  async saveEmojiVariant(emoji:string,tone:EmojiSkinTone):Promise<void> {
    const normalized=fixEmoji(String(emoji||''));
    const skinTone=getEmojiSkinToneVariants(normalized);
    if(!skinTone||!Number.isInteger(tone)||tone<0||tone>5) return;
    const variants=await this.getEmojiVariants();
    const baseEmoji=getEmojiSkinToneBase(normalized);
    variants[baseEmoji]=tone;
    await dispatchHoviyatStateManager('pushToState',['emojiVariants',variants]);
    rootScope.dispatchEvent('emoji_variant',{
      baseEmoji,
      emoji:skinTone.variants[tone],
      tone
    });
  }

  async modifyRecentEmoji(emoji:HoviyatEmoji,add:boolean):Promise<void> {
    if(!emoji||!validEmoji(emoji.emoji)) return;
    const kind:EmojiKind=emoji.docId?'custom':'native';
    const normalized=kind==='native'?getEmojiSkinToneBase(fixEmoji(emoji.emoji)):fixEmoji(emoji.emoji);
    const recent=await this.getRecentEmojis(kind);
    const key=kind==='custom'?String(emoji.docId):normalized;
    const next=add?[key,...recent.filter(item=>item!==key)].slice(0,RECENT_MAX_LENGTH):recent.filter(item=>item!==key).slice(0,RECENT_MAX_LENGTH);
    await dispatchHoviyatStateManager('pushToState',[kind==='custom'?'recentCustomEmoji':'recentEmoji',next]);
    rootScope.dispatchEvent('emoji_recent',{emoji:{...emoji,emoji:normalized},deleted:!add});
  }

  async pushRecentEmoji(emoji:HoviyatEmoji):Promise<void> {
    return this.modifyRecentEmoji(emoji,true);
  }

  async deleteRecentEmoji(emoji:HoviyatEmoji):Promise<void> {
    return this.modifyRecentEmoji(emoji,false);
  }

  async prepareAndSearchEmojis(options:{q?:string;limit?:number;minChars?:number;addCustom?:boolean}={}):Promise<HoviyatEmoji[]> {
    const query=String(options?.q||'').trim();
    const limit=Math.max(1,Math.min(100,Number(options?.limit)||40));
    if(!query) {
      const recent=await this.getRecentEmojis('native');
      const values=[...recent,...POPULAR_EMOJI].map(value=>typeof value==='string'?value:'').filter(Boolean);
      return [...new Set(values)].slice(0,limit).map(emoji=>({emoji}));
    }
    const catalog=this.catalogIndex();
    const direct=catalog.find(entry=>entry.glyph===query);
    if(direct) return [{emoji:direct.glyph}];
    const terms=searchTerms(query);
    if(!terms.length||terms.join('').length<Math.max(1,Number(options?.minChars)||2)) return [];
    const results=catalog.filter(entry=>{
      const haystack=entry.searchText;
      return terms.some(term=>haystack.includes(term));
    }).slice(0,Math.min(limit,40));
    return results.map(entry=>({emoji:entry.glyph}));
  }

  // Custom emoji media is intentionally not fabricated. These methods resolve to
  // empty/missing documents until HOVIYAT has a private custom-emoji media catalog.
  getCustomEmojiDocuments(docIds:Array<string|number>):Promise<undefined[]> {
    return Promise.resolve((docIds||[]).map((_:string|number):undefined=>undefined));
  }
  getCachedCustomEmojiDocuments(docIds:Array<string|number>):undefined[] {
    return (docIds||[]).map((_:string|number):undefined=>undefined);
  }
  getCustomEmojiDocument(_id:string|number):Promise<undefined> {
    return Promise.resolve(undefined);
  }
  getCustomEmojis():unknown[] {
    return [];
  }
  getEmojiGroups(_type:'esg'|'stickers'|'status'|'profilePhoto'):unknown[] {
    return [];
  }
  searchCustomEmoji(_emoticon:string):unknown[] {
    return [];
  }
}
