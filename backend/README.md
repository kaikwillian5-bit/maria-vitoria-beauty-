# Maria Vitória Beauty — Backend de lembretes

Backend separado do `index.html`. Ele recebe os agendamentos enviados pelo frontend, guarda-os em PostgreSQL e verifica a cada minuto quais precisam receber lembrete pelo WhatsApp Cloud API.

## Importante antes de usar

- Este backend **não altera o index.html**.
- O `index.html` atual precisa apontar `API_URL` para a URL pública deste backend. No código que você enviou, ela ainda está como `https://SUA-URL-DO-BACKEND.onrender.com`. Não é necessário mudar o restante do HTML.
- O frontend atual envia uma cópia do agendamento ao criar e exclui pelo endpoint DELETE. Agendamentos antigos que já estão apenas no LocalStorage **não são enviados automaticamente** para o backend. Eles precisarão ser cadastrados novamente ou sincronizados por uma etapa separada.
- O backend precisa ficar hospedado e ativo continuamente para executar os lembretes mesmo com o computador desligado.
- O telefone deve conter DDI + DDD + número (ex.: 5541999999999).
- O número da cliente deve ter consentido em receber mensagens.
- Para mensagens iniciadas pela empresa, use um modelo (template) aprovado pela Meta.
- O banco PostgreSQL é persistente; não use armazenamento temporário do servidor para guardar os agendamentos.

## 1. Instalar localmente

Instale Node.js 20 ou superior e PostgreSQL gerenciado (por exemplo, Neon ou Supabase).

Na pasta deste backend:

```bash
npm install
```

Copie `.env.example` para `.env` e preencha os dados reais.

No Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Depois edite `.env` e execute:

```bash
npm start
```

Teste no navegador:

- `http://localhost:3000/`
- `http://localhost:3000/api/health`

## 2. Configurar o WhatsApp

No painel Meta Developers / WhatsApp:

1. Configure o WhatsApp Business Platform (Cloud API).
2. Obtenha o Access Token e o Phone Number ID.
3. Crie no WhatsApp Manager um modelo de mensagem de categoria apropriada e aguarde aprovação.
4. Configure no `.env`:
   - `WHATSAPP_TOKEN`
   - `WHATSAPP_PHONE_NUMBER_ID`
   - `WHATSAPP_TEMPLATE_NAME`
   - `WHATSAPP_TEMPLATE_LANGUAGE`

O código espera um modelo com quatro variáveis posicionais no corpo:

```text
Olá, {{1}}! Lembramos que você tem um horário para {{2}}, no dia {{3}} às {{4}}.
```

Ordem das variáveis:
1. Nome da cliente
2. Serviço
3. Data
4. Horário

Se o modelo aprovado tiver outra quantidade ou ordem de variáveis, será necessário ajustar `sendWhatsAppTemplate()` em `server.js`.

Documentação oficial: https://developers.facebook.com/docs/whatsapp/cloud-api/

## 3. Endpoints já previstos no frontend

### Salvar agendamento

`POST /api/appointments`

Exemplo de corpo:

```json
{
  "id": "abc123",
  "client": "Maria",
  "phone": "5541999999999",
  "serviceId": "servico1",
  "service": "Manicure",
  "date": "2027-01-10",
  "time": "14:00"
}
```

### Excluir agendamento

`DELETE /api/appointments/abc123`

### Modelo de lembrete

`GET /api/settings/reminder-template`

### Verificar saúde do backend

`GET /api/health`

## 4. Observações importantes

- A verificação roda a cada minuto. Envia quando o horário do agendamento entra na janela das próximas 24 horas; se o serviço ficar fora do ar no momento exato, o envio ocorre no próximo ciclo após voltar. Este projeto básico não é um sistema de fila transacional.
- Se um agendamento for alterado e o frontend reenviar o mesmo `id` pelo POST, o lembrete anterior é reiniciado.
- Se o agendamento for excluído pelo endpoint DELETE, ele deixa de ser considerado.
- O backend não recebe automaticamente alterações feitas apenas no LocalStorage. O frontend atual precisa chamar o POST novamente quando houver edição de data/horário.
- Para produção, proteja os endpoints com autenticação e configure `CORS_ORIGIN` para o domínio real do site, em vez de `*`.
- Nunca publique o `.env`, tokens ou senhas no GitHub.
- O envio pela Meta pode ter cobrança conforme as regras e tarifas vigentes da plataforma.
