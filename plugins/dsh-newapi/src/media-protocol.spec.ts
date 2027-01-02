import { describe, expect, it } from 'vitest'
import {
  MEDIA_COMMAND_RESULT_PREFIX, classifyNonChatCapabilities, decodeMediaCommandResult, defaultNonChatDefaults,
  encodeMediaCommandResult, isMediaServiceKind, mediaContentUrl, parseCommandArgs, parseMediaResultValue,
  sanitizeNonChatDefaults, summarizeMediaResult, type MediaResultValue,
} from './media-protocol.ts'

function sampleValue(): MediaResultValue {
  return {
    version: 1, service: 'image', action: 'generate', model: 'flux-dev', group: 'default', siteId: 's1', siteName: '站点A',
    createdAt: 1730000000000, prompt: '一只猫',
    items: [{
      kind: 'image', path: 'newapi-media/a.png', name: 'a.png', mediaType: 'image/png', bytes: 128,
      attachment: { type: 'image', attachment: { attachmentId: 'att-1', mediaType: 'image/png', bytes: 128, width: 64, height: 64, name: 'a.png' } },
    }],
  }
}

describe('media-protocol capability classification', () => {
  it('classifies image, video, TTS, and STT models while leaving chat models alone', () => {
    expect(classifyNonChatCapabilities({ model_name: 'gpt-image-1' })).toContain('image')
    expect(classifyNonChatCapabilities({ model_name: 'doubao-seedream-4-0-250828' })).toContain('image')
    expect(classifyNonChatCapabilities({ model_name: 'sora-2' })).toEqual(['video'])
    expect(classifyNonChatCapabilities({ model_name: 'kling-v2-5-turbo' })).toEqual(['video'])
    expect(classifyNonChatCapabilities({ model_name: 'wan2.2-t2v-plus' })).toContain('video')
    expect(classifyNonChatCapabilities({ model_name: 'tts-1-hd' })).toEqual(['tts'])
    expect(classifyNonChatCapabilities({ model_name: 'gpt-4o-mini-tts' })).toEqual(['tts'])
    expect(classifyNonChatCapabilities({ model_name: 'whisper-1' })).toEqual(['stt'])
    expect(classifyNonChatCapabilities({ model_name: 'gpt-4o-mini-transcribe' })).toEqual(['stt'])
    for (const chat of ['deepseek-chat', 'gpt-4o', 'gemini-2.5-pro', 'claude-sonnet-4-5']) {
      expect(classifyNonChatCapabilities({ model_name: chat, supported_endpoint_types: ['openai'] })).toEqual([])
    }
  })

  it('respects explicit supported_endpoint_types and function_tags', () => {
    expect(classifyNonChatCapabilities({ model_name: 'custom-img', supported_endpoint_types: ['openai', 'image-generation'] })).toEqual(['image'])
    expect(classifyNonChatCapabilities({ model_name: 'custom-vid', supported_endpoint_types: ['openai-video'] })).toEqual(['video'])
    expect(classifyNonChatCapabilities({ model_name: 'custom-tts', function_tags: ['text-to-speech'] })).toContain('tts')
  })
})

describe('media-protocol defaults sanitizer', () => {
  it('drops unknown keys, bounds numbers, and keeps defaults for bad values', () => {
    const clean = sanitizeNonChatDefaults({
      image: { model: ' flux ', group: ' vip ', size: '1024x1024', n: 99, evil: 'x' },
      tts: { model: 'tts-1', voice: '', speed: 99, format: 'midi' },
      stt: { model: 'whisper-1', translate: true, language: ' zh ' },
      video: { model: 'sora-2', videoProtocol: 'bogus', duration: 5, aspectRatio: '9:16' },
      extraTop: 123,
    })
    expect(clean.image).toEqual({ siteId: undefined, model: 'flux', group: 'vip', size: '1024x1024', quality: undefined, n: defaultNonChatDefaults().image.n })
    expect(clean.tts.voice).toBe('alloy')
    expect(clean.tts.speed).toBeUndefined()
    expect(clean.tts.format).toBe('mp3')
    expect(clean.stt).toEqual({ siteId: undefined, model: 'whisper-1', group: undefined, language: 'zh', translate: true })
    expect(clean.video.videoProtocol).toBe('auto')
    expect(clean.video.duration).toBe(5)
    expect('evil' in clean.image).toBe(false)
    expect('extraTop' in clean).toBe(false)
    expect(isMediaServiceKind('image')).toBe(true)
    expect(isMediaServiceKind('embedding')).toBe(false)
  })
})

describe('media-protocol command args and results', () => {
  it('parses leading flags and preserves verbatim prompt text', () => {
    const parsed = parseCommandArgs('--model=flux-dev --size "1024x1536" --background 一只  戴帽子的猫  "戴墨镜"', ['model', 'size'], ['background'])
    expect(parsed.error).toBeUndefined()
    expect(parsed.flags).toEqual({ model: 'flux-dev', size: '1024x1536', background: 'true' })
    expect(parsed.text).toBe('一只  戴帽子的猫  "戴墨镜"')
    const unknown = parseCommandArgs('--bogus 1 hi', ['model'])
    expect(unknown.error).toContain('--bogus')
    const missing = parseCommandArgs('--model', ['model'])
    expect(missing.error).toContain('需要一个值')
  })

  it('round-trips encoded command result with human summary on first line', () => {
    const value = sampleValue()
    const text = encodeMediaCommandResult(value)
    expect(text.startsWith(MEDIA_COMMAND_RESULT_PREFIX)).toBe(false)
    expect(text.split('\n')[0]).toContain('flux-dev')
    expect(decodeMediaCommandResult(text)).toEqual(value)
    expect(decodeMediaCommandResult('plain text')).toBeUndefined()
    expect(decodeMediaCommandResult(MEDIA_COMMAND_RESULT_PREFIX + '{bad')).toBeUndefined()
    expect(decodeMediaCommandResult(text.replace('"model":"flux-dev"', '"model":"other-model"'))?.model).toBe('other-model')
  })

  it('validates result payloads and builds safe media URLs', () => {
    const value = sampleValue()
    expect(parseMediaResultValue(value)).toEqual(value)
    expect(parseMediaResultValue({ ...value, items: [{ kind: 'image' }] })).toBeUndefined()
    const url = mediaContentUrl(value.items[0]!)
    expect(url.startsWith('/dsh-newapi-media?ref=')).toBe(true)
    expect(decodeURIComponent(url.split('&ct=')[1]!)).toBe('image/png')
  })

  it('summarizes STT transcripts, background jobs, and pending video status', () => {
    const base = sampleValue()
    const stt: MediaResultValue = { ...base, service: 'stt', action: 'transcribe', text: '你好', items: [] }
    expect(summarizeMediaResult(stt)).toContain('你好')
    const job: MediaResultValue = { ...base, service: 'video', action: 'video', items: [], jobId: 'newapi-video-123', statusText: '已提交后台任务' }
    expect(summarizeMediaResult(job)).toContain('已提交后台任务')
  })
})
