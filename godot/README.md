# Ashveil — Godot look-dev

A small test scene for the Godot version: Haven's fountain, the trail north and the first camp. It exists to
nail the visual style (moody stylized lighting, fog, League-style vision) before porting the gameplay.

## Run it

- **In the editor:** open Godot 4.7, choose **Import**, select `godot/project.godot`, then press **F5**.
- **From a terminal:**

  ```powershell
  & "I:\Godot\Godot_v4.7.2-stable_win64.exe" --path godot
  ```

## Controls

| Key | Action |
|---|---|
| Right-click | Move |
| 1 / 2 / 3 | Lighting preset: Day, Dusk, Night with rain |
| V | Toggle fog of war |

## What's in it

- **Painterly ground:** trail with pebbles, plaza tiles, forest floor, cloud shadows.
- **Ghibli-style wind grass:** bends away from units. Tall-grass brush works like League's.
- **Trees:** fluffy, swaying canopies.
- **Lighting:** a warm lantern light on the champion, volumetric fog, ambient occlusion, glow, color grading and a vignette.
- **League-style vision:**
  - Walls block sight.
  - Everything outside your vision is dimmed.
  - Monsters outside vision are hidden.
  - Monsters inside tall grass stay hidden until you enter the grass or get close. Two of them ambush you this way.

## Screenshot mode

Used for automated look checks. This example renders a dusk shot of the camp:

```powershell
& "I:\Godot\Godot_v4.7.2-stable_win64_console.exe" --path godot -- --shot=res://shots/x.png --preset=dusk --pos=1,69 --frames=120
```

The arguments:
- `--shot`: where to save the image.
- `--preset`: lighting preset (day, dusk or night).
- `--pos`: where the champion stands, as `x,z`.
- `--frames`: how many frames to render before capturing.

Add `--nofow` to turn fog of war off. The run also prints GPU and CPU frame times.
