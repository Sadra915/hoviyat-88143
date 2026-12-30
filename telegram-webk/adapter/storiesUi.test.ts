import {describe,expect,it} from 'vitest';
import {storyMediaTypeFromMime,storyStoragePathFromReference} from './storiesUi';

describe('HOVIYAT Web K Stories media contract',()=>{
  it('accepts only private story-media storage references with an owner path',()=>{
    expect(storyStoragePathFromReference('storage://story-media/00000000-0000-4000-8000-000000000001/story.webp'))
      .toBe('00000000-0000-4000-8000-000000000001/story.webp');
    expect(storyStoragePathFromReference('https://example.com/story.webp')).toBeNull();
    expect(storyStoragePathFromReference('storage://story-media/../secret.webp')).toBeNull();
    expect(storyStoragePathFromReference('storage://story-media/')).toBeNull();
  });

  it('accepts only MIME types allowed by the private Storage bucket',()=>{
    expect(storyMediaTypeFromMime('image/jpeg')).toBe('image');
    expect(storyMediaTypeFromMime('image/webp')).toBe('image');
    expect(storyMediaTypeFromMime('video/mp4')).toBe('video');
    expect(storyMediaTypeFromMime('video/quicktime')).toBe('video');
    expect(storyMediaTypeFromMime('image/svg+xml')).toBeNull();
    expect(storyMediaTypeFromMime('application/pdf')).toBeNull();
    expect(storyMediaTypeFromMime('application/octet-stream')).toBeNull();
  });
});
