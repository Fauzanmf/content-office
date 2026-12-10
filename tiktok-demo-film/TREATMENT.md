# Treatment: Kantor Digital to TikTok (Mascot Screencast)

Audience: a TikTok for Developers app reviewer. Language on screen: English captions; the redrawn UI keeps the product's real Indonesian labels.
Length about 64 s, 1920x1080, 30 fps, text on screen only (no voice), original chiptune plus hi-fi score and foley.

**Honesty line.** The film is an animated reconstruction of the real flow, not a screen capture. The first caption and the end card say so, and say the numbers are sample data. It is an addition to a real screen recording, not a replacement for it.

## Three candidate structures

1. **One video's journey.** A single finished video goes from QC to TikTok in both modes, and ends with its stats. Clear, but the permission step (Login Kit) is a footnote, and a reviewer must see every scope.
2. **Scope checklist.** Each scope gets one chapter, in the order a reviewer ticks them: Login Kit and user.info.basic, video.upload, video.publish, video.list. Every scope is a visible UI event and a caption. Risk: a list that never turns.
3. **Connect, use, disconnect.** The owner's trust story: connect an account on purpose, use it in the two modes, then revoke it. Bookends the film with the same card changing state.

**Chosen: 3, built on 2's chapters.** The reviewer's checklist becomes the chapter order, and the story turn is that the same TikTok card goes from "Belum terhubung" to "Terhubung" and back to "Belum terhubung" after Putuskan. It shows that the owner is in control, which is what the review question is about.

## Logline and arc

A small pixel helper that is the software itself walks an owner through connecting one TikTok account, sending a video two ways, reading its numbers and then disconnecting.
Setup: an empty card, no account. Turn: the owner approves four permissions and the card fills. Ending: the account is revoked and the helper falls asleep on the empty card.

## Benchmark

- Learn: Apple "Guided Tour" pacing (one feature per caption), Screen Studio push-ins to the cursor, a mascot that acts out what the software does.
- Do not take: any character, UI, music or footage from those works. The mascot is an original pixel character; the TikTok pages are neutral redraws with no logo.

## Mascot and palette

The product UI keeps its own dark theme (bg #0b1220, panel #111a2e, accent #6366f1, ok #10b981, warn #f59e0b, err #ef4444). No UI element uses cyan, so the mascot is cyan (#22d3ee body, #0e7490 shade) with a white eye pair.

## Chapters and shots (30 fps, camera zoom >= 1, one take inside the screen)

| t | shot | framing / move | why |
|---|---|---|---|
| 0.0-8.0 | **Empty state.** Browser window on wallpaper at www.zanetc.com, Sosmed modal for the sample division "Studio Kuliner", TikTok row says "Belum terhubung". The mascot drops from the tab strip and lands on the "Manajer Sosmed" heading. | wide, slow drift, then push to the TikTok row | hook inside 3 s; diegetic title; shows the domain |
| 8.0-26.0 | **01 Login Kit.** Cursor clicks "Hubungkan". Whip-pan with blur to the TikTok authorization page (URL www.tiktok.com/v2/auth/authorize). Four permission rows tick on the beat; the mascot hops down the list. Click "Authorize". URL returns to www.zanetc.com/api/oauth/tiktok/callback, then the card: "Terhubung: Studio Kuliner". Spotlight freeze. | push-in to cursor, whip, follow mascot along a list, spotlight freeze | shows Login Kit and user.info.basic, with the data it reads |
| 26.0-40.0 | **02 video.upload.** Cara posting = "Kirim ke draf". A job "Resep Soto Ayam" passed QC. Target TikTok: queued, uploading (the mascot rides the progress bar), "terkirim ke draf". Cut-in: a phone-shaped inbox card shows the draft and the creator taps Post. | rack focus to the job, moving floor, pull to the phone card | shows the draft path and that the creator publishes |
| 40.0-52.0 | **03 video.publish.** Cara posting = "Langsung tayang", Privasi = "Hanya saya". A second video uploads and shows done, with the real note "Tayang sebagai privat, jadi belum ada tautan dan statistik." | push-in to the selects, drift on the target | shows the owner-selected mode and the Sandbox privacy limit |
| 52.0-58.0 | **04 video.list.** A published sample video row: views, suka, komentar count up on the beat, sparkline grows. Tag "sample data". | push-in to numbers | shows what video.list reads |
| 58.0-64.5 | **Putuskan.** Cursor clicks Putuskan, the real confirm text appears ("Akses aplikasi di akun itu juga dicabut."), card returns to "Belum terhubung". Window dims, the mascot sleeps on the card. End card as an in-app notice. | pull back to the full window | revoke story; ends where it began |

Camera moves used: slow drift, push-in to cursor, whip-pan with blur, rack focus, pull back, follow the mascot, spotlight freeze (seven).

## Native moves

**Moving floor** (the mascot rides the upload progress bar) at the peak of the draft chapter, and **spotlight freeze** on "Terhubung".

## Beat sheet and cue map

Tempo 120 bpm, 4/4, bar = 2.0 s, 32 bars + a 0.5 s tail. Every chapter starts on a downbeat.

| bars | time | section | event on the beat |
|---|---|---|---|
| 1-4 | 0-8 | empty | drop t=1.0, land on heading t=1.5, caption t=0.5 |
| 5-13 | 8-26 | 01 | click Hubungkan t=9, whip t=10, rows tick t=13, 15, 17, 19, Authorize click t=21, callback t=22, freeze t=24 |
| 14-20 | 26-40 | 02 | queue t=27, upload bar t=30-35, draft pill t=35, phone cut-in t=36-40 |
| 21-26 | 40-52 | 03 | select t=41, 43, upload t=45-48, done t=48, note t=49 |
| 27-29 | 52-58 | 04 | numbers t=53-56, sparkline t=56 |
| 30-32 | 58-64.5 | end | click t=59, confirm t=60, empty t=61, sleep t=62, end card t=62-64.5 |

## Sound design table

| section | ambience | foley | music |
|---|---|---|---|
| empty | quiet room tone | drop whoosh, 8-bit landing thump | synth bass and soft keys, sparse; chip pulse only for the mascot |
| 01 | room tone | trackpad click, whip swish, tick per permission, chime on "Terhubung" | full band: bass, brush kit, keys; chip lead answers the ticks |
| 02 | room tone | progress ticks, notification pop on draft, tap on the phone | drums drop for a bar before the draft pill |
| 03 | room tone | select pops, upload ticks | band returns, chip duet |
| 04 | room tone | counter ticks | chip arpeggio over soft pad |
| end | room tone | click, soft pop, 8-bit sleep sigh | a single held pad; two silences: before "Terhubung" (t=23.0-24.0) and before the sleep (t=61.0-62.0) |

Two J-cuts: the next chapter's tick starts half a bar early at t=25.5 and t=39.5.

## Subtitle and title design

Frosted-glass pill, bottom center, neutral, one accent from the product (indigo). English, system-ui 30 px/600. Chapter pill top-left ("01 Login Kit"); no keystroke HUD because there are no keystrokes. Every caption holds at least max(1.8 s, reading time + 0.6 s). A title is diegetic: the heading "Manajer Sosmed" and the end-card notice.

Captions: (1) "Animated walkthrough of the Kantor Digital to TikTok flow. Sample data." (2) "Each division connects its own TikTok account." (3) "Login Kit: the owner opens TikTok's authorization page." (4) "user.info.basic: read the display name, to show which account is linked." (5) "video.upload: send finished videos to the creator's inbox as drafts." (6) "video.publish: post directly, with the privacy level the owner chose." (7) "video.list: read view, like and comment counts for videos this app posted." (8) "The owner can disconnect at any time. The token is revoked."
