# Mockup Studio

## Instalação no Windows

### Um ficheiro (recomendado)

`Install-Mockup-Studio.cmd` — na raiz do repositório ou na pasta partilhada. Não precisa de git,
de PowerShell manual nem de administrador.

1. Duplo clique em `Install-Mockup-Studio.cmd`. O menu inclui **Check current installation**
   (consulta sem alterações), **Repair app** (instala a versão/build incluída),
   **Restore previous version** (escolhe uma cópia validada), **Install or update**,
   **Remove from this computer**, **Open my files** e **Quit**.
2. Fechar e reabrir o Adobe Illustrator.
3. Abrir **Window > Extensions > Mockup Studio**.
4. Iniciar sessão no vectorizer.ai uma vez (perfil em
   `Documents\VectorizerBridge\vectorizer-profile`).

O `.cmd` tem a versão atual embutida e não precisa do repositório. Descompacta numa pasta
temporária exclusiva, prepara o painel e as dependências, verifica o resultado e só depois
substitui a instalação anterior. Precisa de internet se tiver de obter Node.js ou dependências
do agente; funciona offline se Node.js e dependências já estiverem disponíveis na instalação.
Ativa o `PlayerDebugMode` para CSXS 9-16 e apaga os ficheiros temporários.
Se o Windows impedir todas as alterações a essas chaves do registo, a instalação falha
sem substituir o painel anterior.

O Check não altera ficheiros e devolve código 2 se encontrar problemas. As ações que alteram
a instalação guardam o resultado em `%USERPROFILE%\Documents\VectorizerBridge\installer-log.txt`.
O menu e os scripts PowerShell diretos usam o mesmo bloqueio para evitar alterações simultâneas.

O que escreve (e nada além disso):

- `%APPDATA%\Adobe\CEP\extensions\com.bestofgifts.vectorizerbridge` — a extensão
- `%LOCALAPPDATA%\Programs\nodejs` - apenas se for preciso instalar Node.js privado
- `HKCU\Software\Adobe\CSXS.9-16` -> `PlayerDebugMode = 1`
- `%USERPROFILE%\Documents\VectorizerBridge\backups\installer` - cópias com ficheiros e hashes verificados para restauro; as cópias de builds antigos sem referência são indicadas como snapshots, cuja integridade original não pode ser confirmada

Preserva definições, perfis, SVGs e trabalhos em `%USERPROFILE%\Documents\VectorizerBridge`.
Ao parar o agente, pode limpar o ficheiro temporário `agent-daemon.json`. Também recusa
correr de dentro da pasta instalada, para não copiar a extensão sobre si própria.

Requisitos: Windows 10/11, Illustrator 2025 (29.x) ou mais recente e Chrome ou Edge.
O instalador usa Node.js 22.12+ com npm, ou descarrega o Node.js LTS oficial e verifica o SHA-256.

Antes de substituir uma instalação válida, o instalador guarda uma cópia verificada com
hashes de todos os ficheiros, incluindo dependências. Se a instalação atual estiver danificada,
o Repair substitui-a, mas não a apresenta como backup válido. O restauro verifica a cópia
selecionada antes de alterar o painel e mantém a instalação atual se falhar. Se ainda não
existirem backups, o menu explica como criar o primeiro. O agente em segundo plano é parado
e os processos registados têm de sair antes da troca de pastas.

### Reconstruir o instalador

Depois de alterar o painel (`dist/`, `host/`, `js/`, `agent/` ou `CSXS/`):

```powershell
powershell -ExecutionPolicy Bypass -File tools\build-installer-cmd.ps1
```

O script empacota os ficheiros de runtime e o `install.ps1` em
`tools\installer-header.txt` + payload e reescreve `Install-Mockup-Studio.cmd`. Falha antes de
gerar o ficheiro se faltar algum ficheiro obrigatório.

### Desinstalar

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
```

Ela para o daemon antes de apagar; acrescente `-RemoveDebugMode` para também limpar o
`PlayerDebugMode` de CSXS 9-16. Os dados do utilizador em
`%USERPROFILE%\Documents\VectorizerBridge` são preservados, exceto o ficheiro temporário
`agent-daemon.json` quando o agente é parado.

### Notas

- Para desenvolvimento também pode correr `powershell -ExecutionPolicy Bypass -File .\install.ps1`
  diretamente. É o mesmo instalador que o `.cmd` executa, com a mesma interface de passos; recusa
  correr com o Illustrator aberto a menos que use `-Force`.
- O antigo `install-online.ps1` (instalação a partir de um release do GitHub) foi retirado do
  fluxo e está arquivado em `docs/archive/install-online.ps1`. Existe um único caminho suportado:
  o `Install-Mockup-Studio.cmd`.
