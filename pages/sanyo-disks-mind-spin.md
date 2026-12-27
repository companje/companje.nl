---
title: Mind spin
---
![mind-spin](disks/mind-spin.img)

Twisted rays that turn, on a Sanyo MBC-555. **Watch out: it flickers strongly.**

# How it works
The Sanyo has room for four green pictures in memory and can switch between them with a single instruction. Four pictures from a loop of fourteen are enough here, because after the last one the first fits again.

```nasm
draw:
  mov al,4       ; the first green page
.flip:
  out 10h,al     ; show this page
  mov cx,6000    ; lower = faster
.wait:
  loop .wait
  inc al
  cmp al,8       ; pages 4, 5, 6 and 7
  jb .flip
  jmp draw
```

# Lost and found
I had lost the disk image: every new experiment was written over the previous one. I still had the four pictures and the player, so in December 2026 the disk was put together again. The order and the speed may differ a little from the original.
