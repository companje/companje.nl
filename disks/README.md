# Disk images for the Sanyo MBC-555 emulator

Upload: https://github.com/companje/companje.nl/upload/master/disks (drag the files there, then *Commit changes*).

Link to a disk in a note, and it opens in the emulator on the page:

    [Run SNAKE](/disks/snake.img)
    [MS-DOS 2.11](/disks/msdos211.img)

Written as an image it is a small running screen; several next to each other is fine. A click opens the emulator in a popup over the page:

    ![SNAKE](/disks/snake.img)
    <img src="/disks/snake.img" alt="SNAKE" width="320">
    <img src="/disks/snake.img" alt="SNAKE" width="640" height="400">

- `.img` (160, 180, 320 or 360 KB) or `.hfe`. A disk that boots by itself needs nothing more. For other disks the emulator can start MS-DOS 2.11 (`msdos211.img`) first:
  - `/disks/game.img?run=GAME`: the disk in drive B:, then types `GAME`.
  - `/disks/game.img?basic=GAME`: the disk in drive B:, then runs `GAME.BAS` in BASIC.
  - `/downloads/0001_TimeBandit_Sanyo_MBC55x.hfe?swap=BANDIT`: the disk in drive A: instead of MS-DOS, then types `BANDIT`.
- Text about a disk goes in `pages/sanyo-disks-<name>.md`, with the name of the disk without `.img` or `.hfe`: `pages/sanyo-disks-snake.md` for `snake.img`. The popup shows it next to the screen. Cmd+E in the popup opens that page in the GitHub editor, or a new one when there is none yet.
- Use names without spaces. Upload a file with the same name to replace a disk.
- `msdos211.img` is my disk 0088 with five unreadable sectors of `IO.SYS` and `MSDOS.SYS` replaced by those of another MS-DOS 2.11 disk.
