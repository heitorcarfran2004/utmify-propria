# Conectar as contas

Faça na ordem. Antes de tudo, o painel precisa estar **online** e com a **URL pública** preenchida em **Configurações** (ex.: `https://track.seusite.com`).

## 1. Meta Ads (gastos e campanhas)

1. Gere um token de acesso com as permissões `ads_read`, `ads_management` e `business_management`:
   - **Recomendado (não expira):** Business Manager → Configurações do negócio → Usuários → **Usuários do sistema** → Adicionar (função Administrador) → **Atribuir ativos** (suas contas de anúncio, controle total) → **Gerar novo token** (escolha um app seu e marque as 3 permissões, validade "Nunca").
   - **Rápido (expira em ~2 meses):** [Graph API Explorer](https://developers.facebook.com/tools/explorer/) → marque as 3 permissões → Generate Access Token.
2. No painel: **Integrações → Meta Ads → Conectar perfil** → cole o token.
3. **Ative** as contas de anúncio que quer acompanhar e clique em sincronizar.

Depois disso o painel puxa os gastos sozinho a cada 15 minutos e permite ligar/desligar campanhas e mudar orçamento.

## 2. Plataformas de venda (webhooks)

1. No painel: **Integrações → Nova integração** → escolha a plataforma → copie a URL gerada (`https://seu-endereco/webhook/...`).
2. Na plataforma, cadastre essa URL como webhook/postback e marque todos os eventos de venda:

| Plataforma | Onde cadastrar |
|---|---|
| Wiapy | Integrações → Nova integração → Webhook, em **Todos os checkouts** (valores já chegam em centavos e as UTMs no objeto tracking) |
| Kiwify | Apps → Webhooks → Criar webhook (todos os eventos) |
| Hotmart | Ferramentas → Webhook (API e notificações) → Cadastrar (versão 2.0) |
| Eduzz | Configurações → Webhook / Órbita |
| Perfect Pay | Ferramentas → Webhooks |
| Outras (Cakto, Braip, Ticto, Monetizze, Yampi, Greenn, Lastlink, PagTrust...) | Procure por "Webhook" ou "Postback" nas configurações; escolha a plataforma correspondente (ou "genérico") no painel |

3. Faça uma venda teste (ou use o botão de teste da plataforma). O contador de eventos da integração tem que subir.

Não achou a plataforma? Use **API própria**: `POST /api/v1/orders` com o header `x-api-token` (o token fica em **Configurações**).

## 3. UTMs (ligar cada venda ao anúncio)

1. No painel, página **UTMs**: copie os **parâmetros de URL** e cole em **todos** os anúncios, no campo "Parâmetros de URL" do Gerenciador de Anúncios.
2. Copie o **script** da mesma página e cole no `<head>` da sua página de vendas/presell:
   ```html
   <script src="https://seu-endereco/utms.js" async></script>
   ```
   Ele guarda as UTMs do clique e repassa para os links do checkout.

## 4. Taxas e custos

Em **Taxas e Custos**: imposto (%), taxa de cada gateway (quando o webhook não informa), custo de cada produto e despesas extras. Assim o lucro mostrado é o real.

## 5. API de Conversões (opcional)

Em **Configurações**: ative o envio, cole o **ID do Pixel** e o **token da API de Conversões** (Gerenciador de Eventos → seu Pixel → Configurações → Gerar token). As compras aprovadas passam a ir para o Meta pelo servidor.
