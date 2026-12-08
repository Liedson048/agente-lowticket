// Licenciado para: araujoliedson048@gmail.com
// Checagem de licença do Método SVA. Roda na partida da automação.
// Resposta "bloqueada" encerra a automação. Sem internet ou servidor fora do ar, segue normal.
'use strict';
(async () => {
  if (typeof fetch !== 'function') return;
  try {
    const opc = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(8000) } : {};
    const r = await fetch('https://app.sistemasva.pro/api/licenca/UqnJ5XIiqG0coTYVF8lBxVQIRt0CFuw8', opc);
    const j = await r.json().catch(() => null);
    if (j && j.status === 'bloqueada') {
      console.error('\nAcesso pausado: a licença do Método SVA deste pacote está bloqueada e esta automação não vai rodar.');
      console.error('Se existe um pedido de reembolso em andamento, cancele o pedido na Cakto e o acesso volta sozinho em poucos minutos.');
      console.error('Suporte no WhatsApp: https://wa.me/553287209260\n');
      process.exit(1);
    }
  } catch (e) { /* erro de rede: segue */ }
})();
