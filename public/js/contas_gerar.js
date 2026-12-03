// ============================================================
// GERAR CONTAS DO CLIENTE (parcelas em Contas_Receber) — V.2612031640
// Modal aberto pela aba "Contas a Receber" da ficha do cliente.
// Substitui o formulário Access "02-15-Gera_Conta_Dados".
//
// A conta é feita no servidor (shared/contas-parcelas.js): a tela só mostra.
// Assim a prévia e o que é gravado nunca divergem.
// ============================================================

(function () {
    const API = '/api/contas';
    let opcoes = null;          // empresas e limites
    let previa = null;          // última prévia válida
    let assinaturaPrevia = '';  // campos que geraram a prévia
    let tempo = null;           // debounce
    let gravando = false;

    const $ = (id) => document.getElementById(id);
    const token = () => localStorage.getItem('token');
    // clienteAtual é declarado com let em clientes.js: existe no escopo global, mas não em window
    const clienteSelecionado = () => (typeof clienteAtual !== 'undefined' ? clienteAtual : null);
    const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    // ---------- abrir / fechar

    async function abrir() {
        const cli = clienteSelecionado();
        if (!cli) { alert('Selecione um cliente primeiro.'); return; }

        $('gcClienteNome').textContent = `${cli.Codigo} — ${cli.Cliente_Nome || ''}`;
        $('gcModal').classList.add('show');

        if (!opcoes) await carregarOpcoes();
        limpar();
        $('gcDescricao').focus();
    }

    // Há algo digitado que se perderia ao fechar?
    function temDados() {
        if ($('gcDescricao').value.trim()) return true;
        if ($('gcValorBase').value.trim() || $('gcValorTotal').value.trim()) return true;
        if ($('gcDataPrimeira').value) return true;
        if ($('gcObservacao').value.trim()) return true;
        return false;
    }

    // Janela restrita: só sai pelo X, pelo Cancelar ou pelo Esc — nunca por clique no fundo.
    // E, com o formulário preenchido, ainda pergunta antes de descartar.
    function fechar(forcar = false) {
        if (gravando) return;
        if (!forcar && temDados() && !confirm('Fechar sem gerar as parcelas? O que você preencheu será perdido.')) return;
        $('gcModal').classList.remove('show');
    }

    async function carregarOpcoes() {
        try {
            const r = await fetch(`${API}/gerar/opcoes`, { headers: { Authorization: `Bearer ${token()}` } });
            const d = await r.json();
            if (!d.sucesso) throw new Error(d.mensagem || 'Erro ao carregar opções');
            opcoes = d;

            $('gcEmpresa').innerHTML = '<option value="">Escolha...</option>' +
                d.empresas.map((e) => `<option value="${e.codigo}" data-cc="${e.centro_custo}" data-ccnome="${e.centro_custo_nome || ''}">${e.codigo} — ${e.descricao}</option>`).join('');

            if (d.gravacao === false) {
                $('gcTravado').style.display = 'block';
            }
        } catch (e) {
            console.error(e);
            alert('Não foi possível carregar as empresas.');
        }
    }

    function limpar() {
        ['gcDescricao', 'gcValorBase', 'gcValorTotal', 'gcObservacao'].forEach((id) => { $(id).value = ''; });
        $('gcQtd').value = 12;
        $('gcPasso').value = 1;
        $('gcUnidade').value = 'meses';
        $('gcFimDeSemana').checked = false;
        $('gcPercentual').value = '0';
        $('gcReajusteMeses').value = 6;
        $('gcDataPrimeira').value = '';
        $('gcDataBase').value = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
        $('gcEmpresa').value = '';
        $('gcDuplicado').style.display = 'none';
        modoValor = 'parcela';
        marcarModo();
        atualizarProximoReajuste();
        aoMudarEmpresa();
        aplicarEstadoReajuste();
        aplicarEstadoFimDeSemana();
        limparPrevia();
    }

    function limparPrevia() {
        previa = null;
        assinaturaPrevia = '';
        $('gcPreviaCorpo').innerHTML = '<p class="gc-vazio">Preencha os campos para ver a prévia das parcelas.</p>';
        $('gcResumo').textContent = '';
        $('gcAvisos').innerHTML = '';
        $('gcLinhaTempo').innerHTML = '';
        $('gcBtnGravar').disabled = true;
    }

    // ---------- campos

    let modoValor = 'parcela';   // qual dos dois valores o usuário digitou por último

    // Só um dos dois valores manda: o que o operador digitou por último.
    // O outro fica cinza, com o rótulo "(calculado)", e é preenchido pela prévia.
    function marcarModo() {
        const pelaParcela = modoValor === 'parcela';
        const digitado = pelaParcela ? $('gcValorBase') : $('gcValorTotal');
        const calculado = pelaParcela ? $('gcValorTotal') : $('gcValorBase');

        digitado.classList.remove('gc-calculado');
        calculado.classList.add('gc-calculado');
        calculado.placeholder = 'calculado';
        digitado.placeholder = '0,00';

        $('gcLabelBase').textContent = pelaParcela ? 'Valor base da parcela' : 'Valor base da parcela (calculado)';
        $('gcLabelTotal').textContent = pelaParcela ? 'Valor total do contrato (calculado)' : 'Valor total do contrato';
    }

    // Trocar de campo: o outro é zerado na hora, para nunca haver dois valores
    // brigando na tela. A prévia devolve o calculado em seguida.
    function digitouValor(modo) {
        if (modoValor !== modo) {
            modoValor = modo;
            (modo === 'parcela' ? $('gcValorTotal') : $('gcValorBase')).value = '';
        }
        marcarModo();
        agendarPrevia();
    }

    function corpo() {
        const emp = $('gcEmpresa');
        return {
            codigoCliente: clienteSelecionado()?.Codigo,
            empresa: emp.value === '' ? null : Number(emp.value),
            descricao: $('gcDescricao').value,
            observacao: $('gcObservacao').value,
            modoValor,
            valorBase: $('gcValorBase').value,
            valorTotal: $('gcValorTotal').value,
            qtdParcelas: $('gcQtd').value,
            dataPrimeira: $('gcDataPrimeira').value,
            periodoUnidade: $('gcUnidade').value,
            periodoPasso: $('gcPasso').value,
            empurrarFimDeSemana: $('gcFimDeSemana').checked,
            percentual: $('gcPercentual').value,
            reajusteMeses: $('gcReajusteMeses').value,
            dataBase: $('gcDataBase').value,
            proximoReajuste: $('gcProximoReajuste').value,
        };
    }

    const temReajuste = () => Number(String($('gcPercentual').value).replace(',', '.')) > 0;

    function aplicarEstadoReajuste() {
        const tem = temReajuste();
        $('gcBlocoReajuste').style.display = tem ? '' : 'none';
        $('gcBlocoReajusteMeses').style.display = tem ? '' : 'none';
    }

    function aplicarEstadoFimDeSemana() {
        const semanal = $('gcUnidade').value !== 'meses' &&
            (($('gcUnidade').value === 'semanas' && Number($('gcPasso').value) === 1) ||
             ($('gcUnidade').value === 'dias' && Number($('gcPasso').value) === 7));
        $('gcFimDeSemanaLinha').style.display = semanal ? '' : 'none';
        if (!semanal) $('gcFimDeSemana').checked = false;
    }

    function atualizarProximoReajuste() {
        const base = $('gcDataBase').value;
        const meses = Number($('gcReajusteMeses').value) || 0;
        if (!base || meses < 1) { $('gcProximoReajuste').value = ''; return; }
        const [a, m, d] = base.split('-').map(Number);
        const alvo = new Date(Date.UTC(a, m - 1 + meses, 1));
        const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
        const dt = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth(), Math.min(d, ultimo)));
        $('gcProximoReajuste').value = dt.toISOString().slice(0, 10);
    }

    function aoMudarEmpresa() {
        const op = $('gcEmpresa').selectedOptions[0];
        const cc = op?.dataset?.cc;
        $('gcCentroCusto').textContent = cc
            ? `Cobrança pela conta: ${op.dataset.ccnome || cc} (${cc})`
            : 'Cobrança pela conta: escolha a empresa';
    }

    function atalho(unidade, passo) {
        $('gcUnidade').value = unidade;
        $('gcPasso').value = passo;
        aplicarEstadoFimDeSemana();
        agendarPrevia();
    }

    // ---------- prévia

    function agendarPrevia() {
        $('gcBtnGravar').disabled = true;
        $('gcDuplicado').style.display = 'none';
        clearTimeout(tempo);
        tempo = setTimeout(calcularPrevia, 450);
    }

    const valorDigitado = (c) => String((modoValor === 'total' ? c.valorTotal : c.valorBase) || '').trim();
    const semEmpresa = (c) => c.empresa === null || c.empresa === undefined || c.empresa === '';

    // O que ainda falta para a prévia poder rodar — em vez de desistir calado.
    // A empresa não entra aqui: ela não muda nenhum número, só trava a gravação.
    function faltando(c) {
        const falta = [];
        if (!String(c.descricao || '').trim()) falta.push(['gcDescricao', 'a descrição da conta']);
        if (!(Number(c.qtdParcelas) > 0)) falta.push(['gcQtd', 'a quantidade de parcelas']);
        if (!c.dataPrimeira) falta.push(['gcDataPrimeira', 'a data da 1ª parcela']);
        if (!valorDigitado(c)) {
            falta.push(modoValor === 'total'
                ? ['gcValorTotal', 'o valor total do contrato']
                : ['gcValorBase', 'o valor base da parcela']);
        }
        return falta;
    }

    // Preenche o campo que o operador NÃO digitou
    function preencherCalculado(base, total) {
        if (modoValor === 'total') $('gcValorBase').value = moeda(base);
        else $('gcValorTotal').value = moeda(total);
    }

    // Painel da prévia quando ainda não dá para montar a tabela de parcelas.
    // `espelho` (quando vem) já traz o par parcela ↔ total calculado pelo servidor.
    function mostrarFalta(falta, espelho, silencioso) {
        previa = null;
        assinaturaPrevia = '';
        $('gcBtnGravar').disabled = true;
        $('gcResumo').textContent = '';
        $('gcAvisos').innerHTML = '';
        $('gcLinhaTempo').innerHTML = '';

        const lista = [...falta];
        if (semEmpresa(corpo())) lista.push(['gcEmpresa', 'a empresa que vai contabilizar (role o formulário até CONTABILIZAÇÃO)']);

        const topo = espelho
            ? `<div class="gc-espelho">${espelho.qtdParcelas}× de <b>R$ ${moeda(espelho.base)}</b>
                 &nbsp;·&nbsp; total <b>R$ ${moeda(espelho.total)}</b></div>`
            : '';

        $('gcPreviaCorpo').innerHTML = topo +
            (lista.length
                ? `<p class="gc-falta"><b>Para ver a prévia das parcelas, falta preencher:</b></p>
                   <ul class="gc-falta-lista">${lista.map(([, t]) => `<li>${t}</li>`).join('')}</ul>`
                : '');

        if (!silencioso && lista.length) $(lista[0][0]).focus();
    }

    async function calcularPrevia(silencioso = true) {
        const c = corpo();
        const falta = faltando(c);

        // Sem valor ou sem quantidade não há nem o que espelhar.
        if (falta.length && !(valorDigitado(c) && Number(c.qtdParcelas) > 0)) {
            mostrarFalta(falta, null, silencioso);
            return;
        }
        try {
            const r = await fetch(`${API}/gerar-previa`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
                body: JSON.stringify(c),
            });
            const d = await r.json();
            if (!d.sucesso) {
                $('gcPreviaCorpo').innerHTML = `<p class="gc-erro">${d.mensagem}</p>`;
                $('gcResumo').textContent = '';
                $('gcBtnGravar').disabled = true;
                return;
            }
            // resposta parcial: o formulário ainda não dá a tabela de parcelas,
            // mas o par valor da parcela ↔ total já pode aparecer
            if (d.parcial) {
                preencherCalculado(d.base, d.total);
                mostrarFalta(falta, d, silencioso);
                return;
            }
            previa = d;
            desenharPrevia(d);
            // a assinatura vem DEPOIS de desenhar: desenharPrevia preenche o campo
            // calculado, e com a assinatura tirada antes a gravação acusava
            // "os campos mudaram depois da prévia" sem nada ter mudado
            assinaturaPrevia = JSON.stringify(corpo());
            $('gcBtnGravar').disabled = d.gravacao === false;
        } catch (e) {
            console.error(e);
            $('gcPreviaCorpo').innerHTML = '<p class="gc-erro">Erro ao calcular a prévia.</p>';
        }
    }

    function desenharPrevia(d) {
        // o campo que o usuário NÃO digitou mostra o que o servidor calculou
        preencherCalculado(d.base, d.total);

        $('gcResumo').textContent = d.resumo;

        $('gcAvisos').innerHTML = (d.avisos || [])
            .map((a) => `<div class="gc-aviso">⚠️ ${a}</div>`).join('');

        // linha do tempo do reajuste
        if (d.linhaTempo && d.linhaTempo.length > 1) {
            const primeira = d.parcelas[0];
            const linhas = d.linhaTempo.map((l) => {
                if (l.tipo === 'base') {
                    return `<div class="gc-tl"><span class="gc-tl-data">${l.dataBR}</span><span class="gc-tl-txt">data-base do contrato</span><span class="gc-tl-vlr">R$ ${moeda(l.valor)}</span></div>`;
                }
                const marca = l.antesDaPrimeira ? '<span class="gc-tl-marca">⬅ antes da 1ª parcela</span>' : '';
                return `<div class="gc-tl${l.antesDaPrimeira ? ' gc-tl-antes' : ''}"><span class="gc-tl-data">${l.dataBR}</span><span class="gc-tl-txt">${l.ordem}º reajuste ${marca}</span><span class="gc-tl-vlr">R$ ${moeda(l.valor)}</span></div>`;
            });
            // onde entra a 1ª parcela
            const idx = d.linhaTempo.filter((l) => l.tipo === 'reajuste' && l.antesDaPrimeira).length;
            linhas.splice(idx + 1, 0,
                `<div class="gc-tl gc-tl-parcela"><span class="gc-tl-data">${primeira.vencimentoBR}</span><span class="gc-tl-txt">▸ 1ª parcela sai por</span><span class="gc-tl-vlr">R$ ${moeda(primeira.valor)}</span></div>`);
            $('gcLinhaTempo').innerHTML = `<h4>Linha do tempo do reajuste</h4>${linhas.join('')}`;
        } else {
            $('gcLinhaTempo').innerHTML = '';
        }

        $('gcPreviaCorpo').innerHTML = `
            <table class="gc-tabela">
                <thead><tr><th>#</th><th>Vencimento</th><th>Reaj.</th><th class="gc-dir">Valor</th></tr></thead>
                <tbody>
                    ${d.parcelas.map((p) => `
                        <tr class="${p.mudou ? 'gc-mudou' : ''}">
                            <td>${String(p.numero).padStart(2, '0')}</td>
                            <td>${p.vencimentoBR} <span class="gc-dia">${p.diaSemana}</span></td>
                            <td>${p.reajustes ? `${p.reajustes}º` : '—'}${p.mudou ? ' <span class="gc-seta">▲</span>' : ''}</td>
                            <td class="gc-dir">R$ ${moeda(p.valor)}</td>
                        </tr>`).join('')}
                </tbody>
                <tfoot><tr><td colspan="3">TOTAL</td><td class="gc-dir">R$ ${moeda(d.total)}</td></tr></tfoot>
            </table>`;
    }

    // ---------- gravação

    async function gravar(confirmarDuplicado = false) {
        if (gravando) return;
        if (!previa || assinaturaPrevia !== JSON.stringify(corpo())) {
            alert('Os campos mudaram depois da prévia. Calcule a prévia de novo.');
            await calcularPrevia(false);
            return;
        }
        gravando = true;
        $('gcBtnGravar').disabled = true;
        $('gcBtnGravar').textContent = 'Gravando...';

        try {
            const r = await fetch(`${API}/gerar`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
                body: JSON.stringify({ ...corpo(), confirmarDuplicado }),
            });
            const d = await r.json();

            if (r.status === 409 && d.duplicado) {
                $('gcDuplicado').style.display = 'block';
                $('gcDuplicadoTexto').textContent = d.mensagem;
                return;
            }
            if (!d.sucesso) { alert(d.mensagem || 'Não foi possível gerar as parcelas.'); return; }

            alert(`✅ ${d.qtdParcelas} parcela(s) gerada(s).\n\nLote ${d.lote} (códigos ${d.codigoInicial} a ${d.codigoFinal})\nTotal R$ ${moeda(d.total)}`);
            gravando = false;     // libera o fechamento (o finally refaz isso logo adiante)
            fechar(true);         // já gravou: fecha direto, sem perguntar

            // recarrega a lista da aba sem sair da ficha
            if (typeof window.filtrarContas === 'function') {
                document.getElementById('filtroStatus').value = 'abertas';
                document.getElementById('filtroDataAte').value = '';
                window.filtrarContas(clienteSelecionado().Codigo);
            }
        } catch (e) {
            console.error(e);
            alert('Erro de comunicação ao gerar as parcelas.');
        } finally {
            gravando = false;
            $('gcBtnGravar').disabled = false;
            $('gcBtnGravar').textContent = '✅ Confirmar gravação';
        }
    }

    // ---------- ligações

    // O botão só aparece para quem pode gravar em Contas a Receber.
    // A trava de verdade é no servidor (porteiro de /api/contas); aqui é só para não
    // oferecer o que vai dar 403 (mesma ideia do menu.js).
    async function conferirAcesso() {
        const botao = $('btnGerarContas');
        if (!botao) return;
        try {
            const r = await fetch('/api/usuarios/me/acessos', {
                credentials: 'include',
                headers: { Authorization: `Bearer ${token()}` },
            });
            if (!r.ok) return;
            const d = await r.json();
            if (d.total) return;
            if ((d.acessos || {})['fin.contas_receber'] !== 'alterar') botao.remove();
        } catch { /* na dúvida, deixa o botão: o servidor recusa se for o caso */ }
    }

    document.addEventListener('DOMContentLoaded', () => {
        const botao = $('btnGerarContas');
        if (botao) botao.onclick = abrir;
        conferirAcesso();

        $('gcFechar').onclick = fechar;
        $('gcCancelar').onclick = fechar;
        $('gcBtnPrevia').onclick = () => calcularPrevia(false);
        $('gcBtnGravar').onclick = () => gravar(false);
        $('gcDuplicadoGravar').onclick = () => { $('gcDuplicado').style.display = 'none'; gravar(true); };

        $('gcValorBase').addEventListener('input', () => digitouValor('parcela'));
        $('gcValorTotal').addEventListener('input', () => digitouValor('total'));

        ['gcDescricao', 'gcQtd', 'gcDataPrimeira', 'gcPasso', 'gcUnidade', 'gcFimDeSemana',
         'gcPercentual', 'gcReajusteMeses', 'gcProximoReajuste', 'gcObservacao'].forEach((id) => {
            $(id).addEventListener('input', agendarPrevia);
        });

        $('gcEmpresa').addEventListener('change', () => { aoMudarEmpresa(); agendarPrevia(); });
        $('gcUnidade').addEventListener('change', () => { aplicarEstadoFimDeSemana(); agendarPrevia(); });
        $('gcPasso').addEventListener('input', aplicarEstadoFimDeSemana);
        $('gcPercentual').addEventListener('input', aplicarEstadoReajuste);
        $('gcDataBase').addEventListener('input', () => { atualizarProximoReajuste(); agendarPrevia(); });
        $('gcReajusteMeses').addEventListener('input', atualizarProximoReajuste);

        document.querySelectorAll('#gcModal [data-atalho]').forEach((b) => {
            b.onclick = () => {
                const [u, p] = b.dataset.atalho.split(':');
                atalho(u, Number(p));
            };
        });
        document.querySelectorAll('#gcModal [data-atalho-reaj]').forEach((b) => {
            b.onclick = () => { $('gcReajusteMeses').value = Number(b.dataset.atalhoReaj); atualizarProximoReajuste(); agendarPrevia(); };
        });

        // Clicar no fundo NÃO fecha (pedido do Diniz, 03/12/2026): a janela é restrita.
        document.addEventListener('keydown', (ev) => {
            if (ev.key === 'Escape' && $('gcModal').classList.contains('show')) fechar();
        });
    });
})();

// V.2612031640
