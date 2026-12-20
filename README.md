# Validus Training

A single-file, offline web app for running a 16-week strength block: four waves of rising weight and falling reps, each ending with an all-out set that sets your next training max. Your data stays in your browser; export a backup from Setup.

**Open it:** https://gazgardner86.github.io/validus-training/ — then in Safari tap Share, Add to Home Screen.

**Starting out:** choose 2, 3 or 4 days a week and how long a session can be (the preview shows each day and its time), set your training maxes on the start screen (run the built-in test week, or type a recent heavy set or a 1RM), then Start block. Accessory weights fill in from your first session.

## Development

```
npm install
npm run build   # app.html (plain) and docs/ (the published app)
npm test
```

Edit `src/`, never the built files. See `CLAUDE.md` for how it is put together and the rules the tests enforce.
