# ezXSave

[![Version](https://img.shields.io/github/manifest-json/v/Protocol314/ezXSave)](manifest.json)
[![License](https://img.shields.io/github/license/Protocol314/ezXSave)](LICENSE)
[![Chrome 111+](https://img.shields.io/badge/Chrome-111%2B-4285F4?logo=googlechrome&logoColor=white)](#install)

A Chrome extension that saves X (Twitter) videos as MP4 and GIFs as real GIF files, right from the post.

![Download button in the action row of a post](images/1-download-button.png)

## Features

- **Out of the way**: the button sits next to Share, never on top of the video
- **Best quality**: always picks the highest-bitrate MP4
- **Real GIFs**: converts X's MP4 "GIFs" back to `.gif` in your browser, at the original speed
- **Multiple videos**: saves every video in a post with one click
- **Tidy names**: `username_postID.mp4` or `username_postID.gif`

## Install

1. Download the ZIP from the [latest release](https://github.com/Protocol314/ezXSave/releases/latest) and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder.
4. Refresh any open X tabs.

Requires Chrome 111 or later, or another browser based on it, such as Edge or Whale.

## How it works

| File | Role |
|------|------|
| `js/inject.js` | Picks media URLs out of the post data X has already sent to the page |
| `js/content.js` | Adds the download button and shows progress |
| `js/background.js` | Checks the URL and starts the download |
| `js/offscreen.js` | Decodes the MP4 of a GIF post |
| `js/gif-encoder.js` | Writes the GIF file |

The extension makes no extra API calls and sends nothing to third-party servers. See the [privacy policy](privacy-policy.html).

## Limitations

- Live broadcasts and their replays have no MP4 file, so no button appears.
- GIF files are much larger than X's MP4 versions and use up to 255 colors per frame.
- Changes to X's website may break the extension until it is updated.

Only save content you have the right to use. ezXSave is not affiliated with X Corp.

## License

[MIT](LICENSE)
