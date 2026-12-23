# Gobify V2 — Custom Visualizers

Drop `.js` ES modules in this folder to add custom visualizers to Gobify V2.

Each module should export a default object:

```js
export default {
  id: 'my-custom-viz',
  name: 'My Custom Visualizer',
  draw(ctx, width, height, freqData, energy, theme) {
    // energy = { bass, mid, treble } (0..1)
    // theme = { accent, secondary }
  }
};
```
