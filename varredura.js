/* Varredura automática do estoque F&F — roda na aba do Sales Farma (uq.salesfarma.com.br).
   Ativada pelo favorito "Varredura F&F". Lê o estoque nos horários abaixo e grava no Estoque FFSP,
   que atualiza o app, o HTML de importação e dispara os avisos para a equipe. Não usa o Claude. */
(function () {
  // De 30 em 30 minutos, 24 horas, todos os dias. A F&F atualiza em :04, :24 e :44.
  var SLOTS = [];
  for (var hh = 0; hh < 24; hh++) { SLOTS.push([hh, 6]); SLOTS.push([hh, 36]); }
  var MANTER_SESSAO_MIN = 8;                    // consulta leve a cada 8 min, dia e noite, para o Sales não derrubar o login por inatividade
  var RPC = 'https://hrqsohrhebynjsnmxjkb.supabase.co/rest/v1/rpc/ingest_estoque';
  var KEY = 'sb_publishable_e5wV4RzjmKp5la1xrc5dYw_RaEAKIG4';
  var DIST = '10854165000850';

  if (!/salesfarma\.com\.br$/.test(location.hostname)) { alert('Abra o Sales Farma (uq.salesfarma.com.br), faça o login e clique no favorito de novo.'); return; }
  var eu = document.currentScript;
  var AUTO = !!((eu && eu.dataset.auto) || window.__FF_AUTO);            // iniciada pela extensão do Edge
  var TOKEN = window.__FF_TOKEN || (eu && eu.dataset.token);
  if (!TOKEN) { if (!AUTO) alert('Favorito desatualizado. Peça um novo ao Claude.'); return; }
  if (window.__ffVarredura) { window.__ffVarredura.mostrar(); return; }

  var ls = { get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
  var hhmm = function (d) { return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); };
  var estado = { ultima: ls.get('ff_ultima') || '', precos: ls.get('ff_precos_info') || '', erro: '', rodando: false, alertado: false, mini: AUTO };
  var SETOR_ESTOQUE = '612010';   // só este login grava o estoque; outros logins (BA/SE) leem apenas preços
  var REGIONAL = false;           // login de BA/SE: lê o estoque das F&F de lá
  var ESTOQUE_UFS = ['SP'];       // F&F cujo estoque este login grava
  var DETECTADO = false;          // só varre depois de saber qual login é

  // ---- selo na página ----
  var box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;background:#14201D;color:#fff;font:13px/1.4 Segoe UI,Arial,sans-serif;padding:10px 12px;border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.25);max-width:290px';
  document.body.appendChild(box);
  function dia(d) { return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function proximo(agora) {
    for (var i = 0; i < 8; i++) {
      var d = new Date(agora); d.setDate(d.getDate() + i);
      for (var j = 0; j < SLOTS.length; j++) {
        var t = new Date(d); t.setHours(SLOTS[j][0], SLOTS[j][1], 0, 0);
        if (t > agora) return t;
      }
    }
    return null;
  }
  function render() {
    var p = proximo(new Date());
    if (estado.mini && !estado.erro) {
      box.style.padding = '6px 10px'; box.style.borderRadius = '999px'; box.style.cursor = 'pointer'; box.style.opacity = '.85';
      box.title = 'Varredura F&F ativa — clique para ver detalhes';
      box.innerHTML = '<div style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600"><span style="width:8px;height:8px;border-radius:50%;background:#5BD69A"></span>' + (estado.rodando ? 'Lendo…' : 'Varredura · ' + (p ? hhmm(p) : '—')) + '</div>';
      box.onclick = function () { estado.mini = false; render(); };
      return;
    }
    box.onclick = null; box.style.padding = '10px 12px'; box.style.borderRadius = '10px'; box.style.cursor = ''; box.style.opacity = '1'; box.title = '';
    var cor = estado.erro ? '#FF8A7E' : '#5BD69A';
    box.innerHTML = '<div style="display:flex;align-items:center;gap:8px;font-weight:700"><span style="width:9px;height:9px;border-radius:50%;background:' + cor + '"></span>Varredura F&amp;F ' + (estado.erro ? 'com problema' : 'ativa') + '</div>' +
      (estado.erro ? '<div style="color:#FFCFC9;margin-top:4px">' + estado.erro + '</div>' : '') +
      '<div style="opacity:.8;margin-top:4px">' + (REGIONAL ? 'F&F ' + ESTOQUE_UFS.join(' e ') + ' · ' : '') + 'Última: ' + (estado.ultima || '—') + '<br>Preços (00:01): ' + (estado.precos || '—') + '<br>Próxima: ' + (p ? p.toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '—') + '</div>' +
      '<div style="margin-top:6px;display:flex;gap:6px"><button id="ffv-agora" style="all:unset;cursor:pointer;background:#2446C4;padding:4px 10px;border-radius:6px;font-weight:600">' + (estado.rodando ? 'Lendo…' : 'Varrer agora') + '</button><button id="ffv-min" style="all:unset;cursor:pointer;opacity:.7;padding:4px 6px">minimizar</button></div>' +
      '<div style="opacity:.6;font-size:11px;margin-top:6px">' + (AUTO ? 'Liga sozinha em qualquer aba do Sales. Deixe uma aberta.' : 'Deixe esta aba aberta e não navegue nela.') + '</div>';
    document.getElementById('ffv-agora').onclick = function () { varrer('manual'); };
    document.getElementById('ffv-min').onclick = function (e) { e.stopPropagation(); estado.mini = true; render(); };
  }

  // ---- leitura do estoque ----
  async function lerEstoque(dist) {
    var r = await fetch('/Ecommerce/SaldoEstoque/GetListaSaldoEstoque', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pdistribuidor: [dist || DIST] }), credentials: 'include' });
    var t = await r.text();
    var d = document.createElement('div'); d.innerHTML = t;
    var itens = [], colNome = -1;
    // coluna do nome pelo cabeçalho (Descrição/Produto); se não achar, usa a 1ª coluna com letras
    d.querySelectorAll('th').forEach(function (th, i) { if (colNome < 0 && /descri|produto|nome/i.test(th.textContent)) colNome = th.cellIndex; });
    d.querySelectorAll('tr').forEach(function (tr) {
      var c = Array.prototype.map.call(tr.cells, function (x) { return x.textContent.replace(/\s+/g, ' ').trim(); });
      if (c.length >= 4 && /^\d{12,14}$/.test(c[0])) {
        var n = colNome > 0 && colNome !== 3 ? c[colNome] : '';
        if (!/[A-Za-zÀ-ú]/.test(n)) n = c.find(function (x, i) { return i > 0 && i !== 3 && /[A-Za-zÀ-ú]{3}/.test(x); }) || '';
        itens.push({ e: c[0], n: n.slice(0, 120), q: parseInt(c[3].replace(/\./g, ''), 10) || 0 });
      }
    });
    var pos = (t.match(/\d{2}\/\d{2}\/\d{4},?\s+\d{2}:\d{2}(:\d{2})?/) || [''])[0].replace(',', '');
    if (itens.length < 50) throw new Error('sessao');
    return { itens: itens, pos: pos };
  }
  // ---- preços (PF) por F&F: 1x por dia, a partir de 00:01 ----
  // Para cada estado (SP, BA, SE) em que o login tem cliente, seleciona um cliente daquele estado
  // e lê a tela de pedido, que traz o PF de todos os produtos na F&F dele. Não coloca item no carrinho.
  var RPC_PRECOS = 'https://hrqsohrhebynjsnmxjkb.supabase.co/rest/v1/rpc/ingest_precos';
  var UFS = ['SP', 'BA', 'SE'];
  var DIST_UF = { SP: '10854165000850', BA: '10854165000265', SE: '10854165000699' };
  function jpost(u, obj) {
    return fetch(u, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(obj) });
  }
  function post(u, dados) {
    return fetch(u, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body: new URLSearchParams(dados || {}) });
  }
  async function clientesPorUF() {
    var t = await (await post('/Ecommerce/Farmacia/GetFarmacia', { cnpj: '', descricao: '', setor: '' })).text();
    var d = new DOMParser().parseFromString(t, 'text/html'), por = {};
    d.querySelectorAll('tr').forEach(function (tr) {
      var a = tr.querySelector('a.cnpj'), uf = tr.querySelector('.uf');
      if (!a || !uf) return;
      uf = uf.textContent.trim();
      if (UFS.indexOf(uf) < 0) return;
      (por[uf] = por[uf] || []).push({
        CNPJ: a.textContent.trim(), RAZAOSOCIAL: (tr.querySelector('.razaoSocial') || {}).textContent || '', UF: uf,
        CIDADE: (tr.querySelector('.cidade') || {}).textContent || '', BRICK: a.getAttribute('data-brick') || '0',
        ESTAB_ID: a.getAttribute('data-id') || '', SETOR: a.getAttribute('data-setor') || '',
        FLG_PEDIDO_SELL_IN: a.getAttribute('data-flgpedidosellin') || 'N', LOTR_CODIGO: a.getAttribute('data-lotrcodigo') || '', CNPJ_SEL: a.textContent.trim()
      });
    });
    return por;
  }
  async function precosDoCliente(cli, uf) {
    var c = await (await post('/Ecommerce/Farmacia/ContaItemCarrinho', cli)).json().catch(function () { return {}; });
    if (c && c.QTD && c.QTD !== '0') throw new Error('carrinho');          // há pedido em rascunho: não mexe
    var s = await (await post('/Ecommerce/Farmacia/SetFarmacia', cli)).json().catch(function () { return {}; });
    if (!s || !s.OK) throw new Error('cliente');
    // escolhe a F&F do estado e a condição GERAL, como a tela "Selecione os Distribuidores" faz
    var cnpj = DIST_UF[uf];
    var conds = await (await jpost('/Ecommerce/DistribuidoresInicio/CarregaCondicao', { id: cnpj })).json().catch(function () { return []; });
    if (!conds || !conds.length) throw new Error('condicao');
    var cond = conds.filter(function (x) { return /GERAL/i.test(x.descricao) && !/VALIDADE|CAMPANHA/i.test(x.descricao); })[0] || conds[0];
    await jpost('/Ecommerce/DistribuidoresInicio/DistribuidorUnico', { id: cnpj });
    await jpost('/Ecommerce/DistribuidoresInicio/AtualizaDistribuidor', { ListDistrib: [{ ORDEM: 0, RAZAOSOCIAL: 'F & F - ' + uf, CNPJ_OL: cnpj, CONDCOMID: String(cond.codigo), CONDCOMID_PROGRESSIVA: null, PRAZOID: 0, DESCONTO: 0, FLG_ENVIA_PRECO_PROD_LIBERADO: '0', UF_FATURAMENTO: uf }] });
    var f = new URLSearchParams();
    [['[0].ORDEM', '0'], ['[0].CNPJ_OL', cnpj], ['FLG_DISTRIB_UNICO', 'FALSE'], ['[0].RAZAOSOCIAL', 'F & F - ' + uf], ['[0].FLG_ENVIA_PRECO_PROD_LIBERADO', '0'], ['[0].UF_FATURAMENTO', uf], ['[0].CONDCOMID_PROGRESSIVA', ''], ['[0].CONDCOMID', String(cond.codigo)]].forEach(function (kv) { f.append(kv[0], kv[1]); });
    var t = await (await fetch('/Ecommerce/ItensProdutoPedido/GetProdutoDistribuidor', { method: 'POST', credentials: 'include', body: f })).text();
    var d = new DOMParser().parseFromString(t, 'text/html'), itens = [];
    d.querySelectorAll('tr').forEach(function (tr) {
      var c = Array.prototype.map.call(tr.cells, function (x) { return x.textContent.replace(/\s+/g, ' ').trim(); });
      if (c.length < 2) return;
      var e = (c[0].match(/\b(\d{13})\b/) || [])[1];
      var dist = (c[1].match(/F\s*&\s*F\s*-\s*([A-Z]{2})/) || [])[1];
      var p = (c[1].match(/UF\s+([\d.]*\d,\d{2})/) || [])[1];
      if (e && p && dist === uf) itens.push({ e: e, p: p.replace(/\./g, '').replace(',', '.') });
    });
    return itens;
  }
  // Cadastro CNPJ -> estado dos clientes do setor (o HTML usa para escolher a F&F de cada cliente)
  function enviarClientes(por) {
    var itens = [];
    Object.keys(por).forEach(function (u) { por[u].forEach(function (c) { itens.push({ c: c.CNPJ, u: u, r: c.RAZAOSOCIAL, s: c.SETOR }); }); });
    if (!itens.length) return;
    fetch(RPC.replace('ingest_estoque', 'ingest_clientes'), { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: TOKEN, itens: itens }) }).catch(function () {});
  }
  async function lerPrecos() {
    var por = await clientesPorUF(), res = [];
    enviarClientes(por);
    for (var i = 0; i < UFS.length; i++) {
      var uf = UFS[i], lista = por[uf] || [], feito = false;
      for (var j = 0; j < Math.min(3, lista.length) && !feito; j++) {      // tenta até 3 clientes do estado
        try {
          var itens = await precosDoCliente(lista[j], uf);
          if (itens.length < 50) continue;
          var r = await fetch(RPC_PRECOS, { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: TOKEN, uf: uf, itens: itens }) });
          if (!r.ok) throw new Error('banco ' + r.status);
          var x = await r.json(); res.push(uf + ' ' + (x.mudaram ? x.mudaram + ' mudou' : 'ok')); feito = true;
        } catch (e) { if (String(e.message) === 'carrinho') { res.push(uf + ' pulado (pedido em rascunho)'); feito = true; } }
      }
    }
    return res.join(' · ');
  }
  async function varrerPrecos() {
    if (estado.rodando) return;
    estado.rodando = true; render();
    try { var r = await lerPrecos(); estado.precos = hhmm(new Date()) + (r ? ' · ' + r : ' · nenhuma F&F'); ls.set('ff_precos_info', estado.precos); }
    catch (e) { estado.precos = 'falhou (' + e.message + ')'; }
    estado.rodando = false; render();
  }

  async function enviar(body) {
    var r = await fetch(RPC, { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('banco ' + r.status);
    return r.json();
  }
  async function avisarProblema(msg) {
    if (estado.alertado) return;
    estado.alertado = true;
    try { await enviar({ token: TOKEN, itens: [], posicao: '', erro: msg }); } catch (e) {}
  }
  async function enviarUF(uf, l) {
    var r = await fetch(RPC.replace('ingest_estoque', 'ingest_estoque_uf'), { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: TOKEN, uf: uf, itens: l.itens, posicao: l.pos }) });
    if (!r.ok) throw new Error('banco ' + r.status);
    return r.json();
  }
  async function varrer(motivo) {
    // sem conseguir identificar o login depois de 3 tentativas, segue gravando SP (como sempre foi) enquanto tenta de novo
    if (estado.rodando || (!DETECTADO && tentativas < 3)) return;
    estado.rodando = true; render();
    var partes = [], pos = '';
    try {
      for (var i = 0; i < ESTOQUE_UFS.length; i++) {
        var uf = ESTOQUE_UFS[i];
        var l = await lerEstoque(DIST_UF[uf]);
        var res = uf === 'SP' ? await enviar({ token: TOKEN, itens: l.itens, posicao: l.pos, erro: null }) : await enviarUF(uf, l);
        if (!pos && l.pos) pos = l.pos;
        partes.push((ESTOQUE_UFS.length > 1 || uf !== 'SP' ? uf + ': ' : '') + (res && (res.entrou || res.zerou) ? (res.entrou || 0) + ' entrou, ' + (res.zerou || 0) + ' zerou' : 'sem mudanças') + (res && res.novos ? ', ' + res.novos + ' produto(s) novo(s)' : ''));
      }
      estado.ultima = hhmm(new Date()) + ' (posição ' + (pos ? pos.slice(11, 16) : '—') + ') · ' + partes.join(' · ');
      ls.set('ff_ultima', estado.ultima);
      estado.erro = ''; estado.alertado = false;
    } catch (e) {
      if (String(e.message) === 'sessao') { estado.erro = 'O login do Sales caiu. Entre de novo e clique no favorito Varredura F&F.'; avisarProblema('O login do Sales Farma caiu e a varredura' + (REGIONAL ? ' de BA/SE' : '') + ' parou. Entre de novo no Sales.'); }
      else estado.erro = 'Falha ao gravar (' + e.message + '). Tento de novo no próximo horário.';
    }
    estado.rodando = false; render();
  }

  // ---- relógio ----
  var ultimoKeep = 0;
  function tique() {
    var agora = new Date();
    for (var j = 0; j < SLOTS.length; j++) {
      var t = new Date(agora); t.setHours(SLOTS[j][0], SLOTS[j][1], 0, 0);
      var fim = new Date(t); fim.setMinutes(fim.getMinutes() + 25);
      var chave = dia(agora) + '@' + SLOTS[j][0] + ':' + SLOTS[j][1];
      if ((DETECTADO || tentativas >= 3) && agora >= t && agora < fim && ls.get('ff_slot') !== chave) {
        ls.set('ff_slot', chave);
        varrer('agenda'); break;
      }
    }
    if (!DETECTADO && Date.now() - ultimaDeteccao > 5 * 60000) detectar();
    // preços: uma vez por dia, entre 00:01 e 05:59 (madrugada, para não trocar o cliente selecionado com alguém usando o Sales)
    var hojeP = dia(agora);
    if (agora.getHours() < 6 && (agora.getHours() > 0 || agora.getMinutes() >= 1) && ls.get('ff_precos_dia') !== hojeP && !estado.rodando) {
      ls.set('ff_precos_dia', hojeP);
      varrerPrecos();
    }
    if (Date.now() - ultimoKeep > MANTER_SESSAO_MIN * 60000 && !estado.rodando) {
      ultimoKeep = Date.now();
      lerEstoque().catch(function (e) { if (String(e.message) === 'sessao') { estado.erro = 'O login do Sales caiu. Entre de novo e clique no favorito Varredura F&F.'; render(); avisarProblema('O login do Sales Farma caiu e a varredura parou. Entre de novo no Sales e clique no favorito "Varredura F&F".'); } });
    }
    render();
  }
  window.__ffVarredura = { mostrar: function () { estado.mini = false; render(); }, precosAgora: varrerPrecos };
  // Descobre qual login está aberto: 612010 grava SP; os demais (BA/SE) gravam as F&F dos estados dos seus clientes.
  // Se não conseguir descobrir, não varre e tenta de novo em 5 minutos (nunca assume SP por engano).
  var detectando = false, ultimaDeteccao = 0, tentativas = 0;
  function detectar() {
    if (DETECTADO || detectando) return;
    detectando = true; ultimaDeteccao = Date.now(); tentativas++;
    var setorPagina = ((document.body ? document.body.innerText : '').match(/Bem-vindo,[\s\S]{0,80}?\((\d{6})\)/) || [])[1];
    if (setorPagina === SETOR_ESTOQUE) { ESTOQUE_UFS = ['SP']; DETECTADO = true; detectando = false; render(); return; }
    if (setorPagina) {                       // outro setor (BA/SE): já começa com as duas F&F e confirma pelos clientes depois
      REGIONAL = true; ESTOQUE_UFS = ['BA', 'SE']; DETECTADO = true; render();
      var k0 = 'ff_primeira_BASE'; if (!ls.get(k0)) { ls.set(k0, '1'); varrer('primeira'); }
    }
    clientesPorUF().then(function (por) {
      var s = setorPagina || null; Object.keys(por).forEach(function (u) { if (!s && por[u][0]) s = por[u][0].SETOR; });
      if (!s) return;                                                     // lista veio vazia: tenta depois (ou segue com BA/SE)
      if (s === SETOR_ESTOQUE) ESTOQUE_UFS = ['SP'];
      else {
        var ufs = Object.keys(por).filter(function (u) { return u !== 'SP'; }).sort();
        if (!ufs.length) return;
        REGIONAL = true; ESTOQUE_UFS = ufs;
      }
      DETECTADO = true; render();
      enviarClientes(por);
      var k = 'ff_primeira_' + ESTOQUE_UFS.join('');
      if (REGIONAL && !ls.get(k)) { ls.set(k, '1'); varrer('primeira'); }
    }).catch(function () {}).then(function () { detectando = false; });
  }
  window.__ffVarredura.estado = function () { return { detectado: DETECTADO, regional: REGIONAL, ufs: ESTOQUE_UFS }; };
  detectar();
  render();
  ultimoKeep = Date.now();
  tique();
  setInterval(tique, 60000);
})();
