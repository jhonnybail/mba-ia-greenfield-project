# Video fixtures

## sample.mp4

A ~2 second, 320x240, H.264 + AAC MP4, generated with:

```bash
ffmpeg -y -f lavfi -i "testsrc=duration=2:size=320x240:rate=25" \
  -f lavfi -i "sine=frequency=440:duration=2" \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest sample.mp4
```

## not-a-video.mp4

Plain text bytes with an `.mp4` extension, used to exercise the "not a video" failure path:

```bash
printf 'this is not a valid video file, just plain text bytes with an .mp4 extension\n' > not-a-video.mp4
```
