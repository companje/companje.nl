---
title: "Raycast Bend Tunnel"
---
<img src="disks/tunnel-pages.img" alt="tunnel-pages" width="640" height="400">

The Sanyo MBC-555 is too slow to calculate this tunnel effect in realtime. What you're looking at is a 4 frame animation that uses the 4 pages in the green channel of the Sanyo memory.

So the animation itself does play in realtime, about 19 pictures per second, by page flipping: the Sanyo only switches to the next page. But the frames are pre-generated. Calculating the four of them on the Sanyo itself takes about 20 minutes (more about that below).

**Credits:** the idea of this tunnel comes from HellMood/DESiRE. It is the [Raycast bent tunnel](http://www.sizecoding.org/wiki/Memories#Raycast_bent_tunnel) from [Memories](https://www.pouet.net/prod.php?which=85227), a demo of only 256 bytes.

# Switching pages
Once the four pictures are in memory, this is the whole animation. The number of a page goes to port `10h`, and the Sanyo shows that page at once. Nothing is copied or drawn.

```nasm
draw:
  mov al,4          ; first green page
.flip:
  out 10h,al        ; show this page
  mov cx,11000      ; lower = faster
.wait:
  loop .wait
  inc al
  cmp al,8          ; pages 4, 5, 6, 7
  jb .flip
  jmp draw
```

Without the wait loop it would go far too fast. One `loop` takes 17 clock ticks, so 11000 of them at 3.58 MHz is about 1/20 of a second per picture.

# A ray for every pixel
The pictures were made on a modern computer, with a sketch in Processing. For every pixel it follows a ray into the tunnel, step by step, until it hits a wall (I shortened the code on this page a little):

```java
for (int step = 9; step < 96; step++) {
  int bentX = px + step;       // the bend
  int projX = bentX * step;
  int projY = py * step;

  hit = ((projY >> 8) ^ (projX >> 8)) + 4;
  if ((hit & -8) != 0) {       // a wall
    depth = step;
    break;
  }
}
```

- `px` and `py` are the distance to the middle of the tunnel. Multiplied by `step` they grow with the depth, so a ray near the middle travels further before it hits something.
- `px + step` is what bends the tunnel: the deeper the ray, the more it moves to the side. Take out `+ step` and the tunnel is straight.
- The `^` (XOR) and the `& -8` are the wall. As long as `hit` is 0 to 7 the ray is still inside.

This is also why the Sanyo can't keep up. One picture of 640x200 has 128,000 rays, and every step takes two multiplications. A ray takes 12 steps on average, so that is 3.1 million multiplications for one picture. At 128 clock ticks or more each, an 8088 needs almost two minutes for the multiplications alone. And that is not all it has to do.

# The original
On a faster PC the tunnel does run in realtime. This is the code by HellMood/DESiRE from Memories, as published with a full explanation on [SizeCoding](http://www.sizecoding.org/wiki/Memories#Raycast_bent_tunnel) ([CC BY](https://creativecommons.org/licenses/by/4.0/)):

```nasm
  mov cl,-9         ; start with depth 9 (moves backwards)
  fx5L:
  push dx           ; save DX, destroyed inside the loop
    mov al,dh       ; Get Y into AL
    sub al,100      ; Centering Y has to be done "manually".
    imul cl         ; Multiply AL=Y by the current distance, to get a projection(1)
    xchg ax,dx      ; Get X into AL, while saving the result in DX (DH)
    add al,cl       ; add distance to projection, (bend to the right)
    imul cl         ; Multiply AL=X by the current distance, to get a projection(2)
    mov al,dh       ; Get projection(1) in AL
    xor al,ah       ; combine with projection(2)
    add al,4        ; center the walls around 0
    test al,-8      ; check if the wall is hit
  pop dx            ; restore DX
  loopz fx5L        ; repeat until "hit" or "iter=max"
  sub cx,bp         ; offset depth by time
  xor al,cl         ; XOR pattern for texture
  aam 6             ; irregular pattern with MOD 6
  add al,20         ; offset into grayscale palette
```

All parts of my sketch are in it: the start at depth 9, the bend, the XOR, the `-8` for the wall and the six shades.

# Stripes and depth
The place where the ray stops gives the brightness. Deeper is lighter, and the stripes on the wall have six shades:

```java
int stripe = (hit ^ (depth + (t >> 1))) % 6;
if (stripe < 0) stripe += 6;

int fog = constrain(depth * 2, 0, 170);
int shade = 28 + fog + stripe * 14;
```

Only `t` is different in the four pictures: 0, 5, 10 and 15. The shape of the tunnel stays exactly the same, only the stripes move. That is enough to make it look as if you are flying through it.

# From shades to dots
A pixel in the green memory is on or off. So the shades become dots, with Atkinson dithering: choose on or off, and pass the error on to six neighbours that still have to be done.

```java
int out = shade >= 128 ? 255 : 0;
int error = (shade - out) / 8;

spread(x + 1, y,     error);
spread(x + 2, y,     error);
spread(x - 1, y + 1, error);
spread(x,     y + 1, error);
spread(x + 1, y + 1, error);
spread(x,     y + 2, error);
```

Six times 1/8 is not everything: a quarter of the error is thrown away. That gives more contrast, with clean white in the light part at the end of the tunnel.

# How long does the Sanyo need?
I did try it: I wrote several versions in 8088 assembly that calculate the tunnel on the Sanyo itself. This is how long they take for all four pictures, in the emulator on this page, which counts the clock ticks of the 8088. A real Sanyo may differ a little.

- **Every pixel, with dithering: 20 minutes.** That is 5 minutes per picture. For 19 pictures per second the Sanyo would have to be more than 5000 times faster.
- **Without dithering: 18 minutes.** So the dots are not the problem, the rays are. And it looks a lot worse.
- **Remember the rays: 13 minutes.** The shape is the same in all pictures, so a ray that was followed for one picture can be used again for the others.
- **A table with all rays: 5.5 minutes.** See below.
- **One ray per block of 8x4 pixels: 35 seconds.** Only 4,000 rays per picture instead of 128,000, and a ready-made dot pattern for each block.

Every pixel, with dithering:

![Tunnel calculated by the 8088, with Atkinson dithering](/img/sanyo-tunnel/dither.png)

Without dithering:

![Tunnel in only black and green, without dithering](/img/sanyo-tunnel/threshold.png)

One ray per block of 8x4 pixels:

![Tunnel with one ray per block and a dot pattern](/img/sanyo-tunnel/bayer.png)

# 173 is enough
The 8088 has no fractions, so it calculates with whole numbers. Zoomed in to a view of 30 degrees, neighbouring pixels often get the same `px`. A line of 640 pixels has only 173 different values. That makes 173 x 200 = 34,600 different rays instead of 128,000.

So the program first makes a table with the result of every ray, which takes 65 seconds. After that a picture is a matter of looking up, shading and dithering: 67 seconds. The four pictures are exactly the same as those of the slow version, down to the last pixel.

# From the middle outwards
If you have to wait that long, there should be something to see. The 13 minute version starts in the middle and grows outwards, block by block, with a red bar at the bottom that shows how far it is. The first picture is ready after 5 minutes. The other three are made on hidden pages, and share their rays:

```nasm
  mov al,[frame_index]
  cmp al,[cache_builder_frame]
  jne .cached_geometry ; ray is known
  call calculate_px
  call raycast
```

When all four are ready, it does what the disk on this page does: flip the pages.

# Compressed pictures
I also made a version with the four pictures compressed with LZSS: 12.5 KB instead of 64 KB. LZSS replaces a piece that was there before by "go back so many bytes and copy so many". Normally that needs extra memory for what was there before. Here the program just reads it back from the screen:

```nasm
  push es
  pop ds        ; read from the screen
  mov si,di
  sub si,bx     ; so many bytes back
  xor ch,ch
  sub bp,cx
  rep movsb     ; write to the screen
```

It unpacks about 5 pictures per second. Fun to watch, but page flipping is a lot smoother.

# The order of the bytes
The Sanyo does not store a picture line by line. Four bytes in a row are four lines below each other, a block of 8x4 pixels. Then comes the block to the right of it. In a picture 80 bytes wide, the byte for pixel `x,y` is here:

```java
int offset = y/4 * 320 + x/8 * 4 + y%4;
int bit    = 7 - x%8;
```

The pictures are on the disk in that order already, 16,000 bytes each, so the program only has to copy them.

# Loading: the order matters
The boot sector loads everything from address `10000h`: about 110 bytes of program, followed by the four pictures. Then each picture is copied to its own page:

```nasm
  mov ax,GREEN_PAGE_7
  mov es,ax
  xor di,di
  mov si,frame_15
  mov cx,PLANE_BYTES/2  ; 8000 words
  rep movsw
```

The pages are filled in this order:

1. page 4 at `08000h`, the picture for `t` = 0
2. page 7 at `3C000h`, `t` = 15
3. page 6 at `2C000h`, `t` = 10
4. page 5 at `1C000h`, `t` = 5

Page 5 has to be the last one. It is in the middle of the memory where the disk was just loaded, on top of the picture for page 7. Copy that one first, and nothing gets lost.

The address of page 4 is the one that MAME and the emulator on this page use. On my real MBC-555 page 4 is at `0C000h`, so a real Sanyo needs a disk that is built with that address.
