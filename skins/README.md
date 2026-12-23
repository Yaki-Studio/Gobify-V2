# Gobify V2 — Custom Skins

Drop `.css` files into this folder to add custom UI skins to Gobify V2.

Each skin CSS file should scope its rules to `[data-skin="<filename-without-ext>"]`:

```css
/* Example: neon-deck.css */
[data-skin="neon-deck"] .panel {
  border-radius: 0;
  border: 2px solid #00f0ff;
}
```

Gobify V2 automatically detects `.css` files in `desktop/skins/` and adds them to **Theme Studio → UI Skin**.
