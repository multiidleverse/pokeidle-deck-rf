// Atualização automática: baixa a versão nova em segundo plano e instala ao reiniciar ou ao sair.
// A descoberta continua sendo a checagem das releases (main.js); aqui é só o download e a instalação.
// Se o download falhar, a barra volta a oferecer o link da release.
function create({ autoUpdater, onChange }) {
  let status = null; // null | { downloading, percent } | { ready } | { failed }
  const set = (s) => { status = s; onChange(s); };
  const fail = () => { if (!status || !status.ready) set({ failed: true }); };

  autoUpdater.autoDownload = true;
  autoUpdater.on('download-progress', (p) => {
    const percent = Math.round(p.percent || 0);
    if (status && status.downloading && status.percent !== percent) set({ downloading: true, percent });
  });
  autoUpdater.on('update-downloaded', () => set({ ready: true }));
  autoUpdater.on('error', fail);

  return {
    status: () => status,
    async download() {
      if (status && (status.downloading || status.ready)) return;
      set({ downloading: true, percent: 0 });
      try {
        const r = await autoUpdater.checkForUpdates();
        // sem latest.yml mais novo que a versão instalada não há o que baixar
        if (!r || r.isUpdateAvailable === false) return fail();
        await r.downloadPromise;
      } catch { fail(); }
    },
    // instala sem assistente e reabre o deck
    install() { autoUpdater.quitAndInstall(true, true); },
  };
}

module.exports = { create };
