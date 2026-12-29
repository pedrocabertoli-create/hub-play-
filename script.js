const $ = selector => document.querySelector(selector);

const GOOGLE_CLIENT_ID =
  "525655098434-dq3jtdk25qf991hoqj4jmuele6coeusp.apps.googleusercontent.com";

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

const FOLDER_NAME = "HUB PLAY";
const DATA_FILE_NAME = "hub-play-data.json";

const state = {
  library: [],
  favorites: [],
  history: [],
  currentMedia: null
};

let accessToken = null;
let tokenClient = null;
let driveFolderId = null;
let dataFileId = null;
let pendingFiles = [];
let objectUrls = [];
let connected = false;
let savingMetadata = false;
let metadataSaveQueued = false;

// --------------------------------------------------
// INTERFACE DE CONEXÃO
// --------------------------------------------------

const connectionArea = document.createElement("div");

connectionArea.id = "driveConnection";
connectionArea.style.cssText = `
  display:flex;
  align-items:center;
  gap:10px;
  flex-wrap:wrap;
  margin:12px 0;
`;

connectionArea.innerHTML = `
  <button id="connectDriveButton" class="primary-button">
    ☁ Conectar Google Drive
  </button>
  <span id="driveStatus" aria-live="polite">
    Drive não conectado
  </span>
`;

const topbar = $(".topbar");

if (topbar) {
  topbar.insertAdjacentElement("afterend", connectionArea);
}

function setStatus(message) {
  const status = $("#driveStatus");
  if (status) status.textContent = message;
}

function setConnectButton(text, disabled = false) {
  const button = $("#connectDriveButton");

  if (!button) return;

  button.textContent = text;
  button.disabled = disabled;
}

function showError(message) {
  console.error(message);
  setStatus(message);
}

// --------------------------------------------------
// GOOGLE DRIVE - AUTENTICAÇÃO
// --------------------------------------------------

function connectDrive() {
  if (!window.google?.accounts?.oauth2) {
    alert(
      "O sistema de autorização do Google ainda está carregando. " +
      "Aguarde alguns segundos e tente novamente."
    );
    return;
  }

  if (!tokenClient) {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: DRIVE_SCOPE,

      callback: async response => {
        if (response.error) {
          showError("Não foi possível autorizar o Google Drive.");
          setConnectButton("☁ Conectar Google Drive");
          return;
        }

        accessToken = response.access_token;
        connected = true;

        setStatus("Conectando à biblioteca...");
        setConnectButton("Conectado ao Google Drive", true);

        try {
          await initializeDrive();

          setStatus(
            "Drive conectado. Confira se escolheu pedrocabertoli@gmail.com."
          );

          setConnectButton("✓ Google Drive conectado", true);

          if (pendingFiles.length) {
            const files = [...pendingFiles];
            pendingFiles = [];

            await uploadFiles(files);
          }
        } catch (error) {
          console.error(error);

          accessToken = null;
          connected = false;

          setStatus("Erro ao acessar o Drive: " + error.message);
          setConnectButton("☁ Tentar conectar novamente");
        }
      }
    });
  }

  tokenClient.requestAccessToken({
    prompt: "select_account"
  });
}

$("#connectDriveButton").addEventListener("click", connectDrive);

// --------------------------------------------------
// GOOGLE DRIVE - REQUISIÇÕES
// --------------------------------------------------

async function driveRequest(url, options = {}) {
  if (!accessToken) {
    throw new Error("Conecte sua conta Google primeiro.");
  }

  const headers = new Headers(options.headers || {});
  headers.set("Authorization", "Bearer " + accessToken);

  const response = await fetch(url, {
    ...options,
    headers
  });

  if (!response.ok) {
    let detail = "";

    try {
      const data = await response.json();
      detail = data.error?.message || "";
    } catch {
      detail = "";
    }

    if (response.status === 401) {
      accessToken = null;
      connected = false;
      setStatus("Autorização expirada. Conecte novamente.");
      setConnectButton("☁ Conectar Google Drive");
    }

    throw new Error(
      detail || `Erro do Google Drive (${response.status}).`
    );
  }

  if (response.status === 204) return null;

  const contentType = response.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    return response.json();
  }

  return response;
}

async function listDriveFiles(query) {
  const params = new URLSearchParams({
    q: query,
    fields: "files(id,name,mimeType,size,createdTime,modifiedTime)",
    pageSize: "100",
    spaces: "drive"
  });

  const result = await driveRequest(
    "https://www.googleapis.com/drive/v3/files?" + params
  );

  return result.files || [];
}

// --------------------------------------------------
// PASTA HUB PLAY
// --------------------------------------------------

async function getOrCreateFolder() {
  const query =
    "name='" + FOLDER_NAME + "' and " +
    "mimeType='application/vnd.google-apps.folder' and " +
    "trashed=false";

  const folders = await listDriveFiles(query);

  if (folders.length) {
    driveFolderId = folders[0].id;
    return;
  }

  const folder = await driveRequest(
    "https://www.googleapis.com/drive/v3/files",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        name: FOLDER_NAME,
        mimeType: "application/vnd.google-apps.folder"
      })
    }
  );

  driveFolderId = folder.id;
}

// --------------------------------------------------
// METADADOS DA BIBLIOTECA
// --------------------------------------------------

function getMetadataObject() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    favorites: state.favorites,
    history: state.history
  };
}

async function getOrCreateMetadataFile() {
  const query =
    "'" + driveFolderId + "' in parents and " +
    "name='" + DATA_FILE_NAME + "' and trashed=false";

  const files = await listDriveFiles(query);

  if (files.length) {
    dataFileId = files[0].id;
    return;
  }

  const metadata = {
    name: DATA_FILE_NAME,
    mimeType: "application/json",
    parents: [driveFolderId]
  };

  const boundary = "hub_play_boundary";

  const body = new Blob([
    `--${boundary}\r\n`,
    "Content-Type: application/json; charset=UTF-8\r\n\r\n",
    JSON.stringify(metadata),
    `\r\n--${boundary}\r\n`,
    "Content-Type: application/json\r\n\r\n",
    JSON.stringify(getMetadataObject()),
    `\r\n--${boundary}--`
  ], {
    type: "multipart/related; boundary=" + boundary
  });

  const created = await driveRequest(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
    {
      method: "POST",
      headers: {
        "Content-Type": "multipart/related; boundary=" + boundary
      },
      body
    }
  );

  dataFileId = created.id;
}

async function loadRemoteMetadata() {
  if (!dataFileId) return;

  const response = await driveRequest(
    `https://www.googleapis.com/drive/v3/files/${dataFileId}?alt=media`
  );

  const metadata = await response.json();

  state.favorites = Array.isArray(metadata.favorites)
    ? metadata.favorites
    : [];

  state.history = Array.isArray(metadata.history)
    ? metadata.history
    : [];
}

async function saveRemoteMetadata() {
  if (!connected || !dataFileId) return;

  if (savingMetadata) {
    metadataSaveQueued = true;
    return;
  }

  savingMetadata = true;

  try {
    do {
      metadataSaveQueued = false;

      const data = JSON.stringify(getMetadataObject());

      await driveRequest(
        `https://www.googleapis.com/upload/drive/v3/files/${dataFileId}?uploadType=media`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json"
          },
          body: data
        }
      );
    } while (metadataSaveQueued);

  } catch (error) {
    console.error("Erro ao sincronizar dados:", error);
    setStatus("Não foi possível sincronizar favoritos e histórico.");
  } finally {
    savingMetadata = false;
  }
}

// --------------------------------------------------
// CARREGAR A BIBLIOTECA DO DRIVE
// --------------------------------------------------

async function loadRemoteLibrary() {
  const query =
    "'" + driveFolderId + "' in parents and trashed=false";

  const files = await listDriveFiles(query);

  state.library = files
    .filter(file => file.name !== DATA_FILE_NAME)
    .filter(file =>
      file.mimeType.startsWith("video/") ||
      file.mimeType.startsWith("audio/")
    )
    .map(file => ({
      id: file.id,
      driveId: file.id,
      name: file.name,
      type: file.mimeType.startsWith("video/") ? "video" : "audio",
      mimeType: file.mimeType,
      size: Number(file.size || 0),
      date: file.createdTime || file.modifiedTime
    }));

  renderLibrary();
  renderFavorites();
  renderHistory();
  renderDownloads();
}

async function initializeDrive() {
  await getOrCreateFolder();
  await getOrCreateMetadataFile();
  await loadRemoteMetadata();
  await loadRemoteLibrary();

  saveLocalData();
}

// --------------------------------------------------
// UPLOAD AUTOMÁTICO PARA O DRIVE
// --------------------------------------------------

async function uploadFileToDrive(file) {
  const mimeType = file.type ||
    (file.name.toLowerCase().endsWith(".mp3")
      ? "audio/mpeg"
      : "application/octet-stream");

  const metadata = {
    name: file.name,
    mimeType,
    parents: [driveFolderId]
  };

  // Inicia o upload resumível.
  const start = await driveRequest(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,createdTime",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": mimeType,
        "X-Upload-Content-Length": String(file.size)
      },
      body: JSON.stringify(metadata)
    }
  );

  const uploadUrl = start.headers.get("Location");

  if (!uploadUrl) {
    throw new Error("O Google não retornou o endereço do upload.");
  }

  // Envia o conteúdo do arquivo.
  const result = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": mimeType
    },
    body: file
  });

  if (!result.ok) {
    throw new Error("Falha ao enviar o arquivo: " + file.name);
  }

  const uploaded = await result.json();

  return {
    id: uploaded.id,
    driveId: uploaded.id,
    name: uploaded.name,
    type: mimeType.startsWith("video/") ? "video" : "audio",
    mimeType,
    size: Number(uploaded.size || file.size),
    date: uploaded.createdTime || new Date().toISOString()
  };
}

async function uploadFiles(files) {
  if (!connected || !driveFolderId) {
    pendingFiles.push(...files);
    connectDrive();
    return;
  }

  for (const file of files) {
    const validType =
      file.type.startsWith("video/") ||
      file.type.startsWith("audio/");

    if (!validType) {
      alert("Arquivo ignorado: " + file.name);
      continue;
    }

    try {
      setStatus("Enviando: " + file.name);

      const media = await uploadFileToDrive(file);

      state.library.push(media);

      renderLibrary();
      renderDownloads();

      setStatus("Enviado ao Google Drive: " + file.name);

      await saveRemoteMetadata();

    } catch (error) {
      console.error(error);

      setStatus("Erro ao enviar " + file.name + ": " + error.message);

      alert(
        "Não foi possível enviar " + file.name +
        "\n\n" + error.message
      );
    }
  }

  saveLocalData();
}

// --------------------------------------------------
// ARMAZENAMENTO LOCAL DE APOIO
// --------------------------------------------------

function saveLocalData() {
  try {
    localStorage.setItem("hubPlayData", JSON.stringify({
      favorites: state.favorites,
      history: state.history
    }));
  } catch (error) {
    console.warn("Não foi possível salvar os dados locais.", error);
  }
}

function loadLocalData() {
  try {
    const saved = JSON.parse(
      localStorage.getItem("hubPlayData") || "{}"
    );

    state.favorites = saved.favorites || [];
    state.history = saved.history || [];

  } catch (error) {
    console.warn("Não foi possível recuperar os dados locais.", error);
  }
}

// --------------------------------------------------
// NAVEGAÇÃO
// --------------------------------------------------

function navigate(page) {
  document.querySelectorAll(".page").forEach(section => {
    section.classList.toggle("active", section.id === page);
  });

  document.querySelectorAll(".nav-item").forEach(button => {
    button.classList.toggle("active", button.dataset.page === page);
  });

  window.scrollTo({ top: 0, behavior: "smooth" });
}

document.querySelectorAll("[data-page]").forEach(button => {
  button.addEventListener("click", () => navigate(button.dataset.page));
});

document.querySelectorAll("[data-go]").forEach(button => {
  button.addEventListener("click", () => navigate(button.dataset.go));
});

// --------------------------------------------------
// SELEÇÃO DE ARQUIVOS
// --------------------------------------------------

function createFileInput(type) {
  const input = document.createElement("input");

  input.type = "file";
  input.accept = type === "video" ? "video/*" : "audio/*";
  input.multiple = true;
  input.hidden = true;

  input.addEventListener("change", async () => {
    const files = Array.from(input.files || []);

    if (files.length) {
      await uploadFiles(files);
    }

    input.value = "";
  });

  document.body.appendChild(input);

  return input;
}

const videoInput = createFileInput("video");
const audioInput = createFileInput("audio");

function addImportButton(section, type) {
  const heading = section.querySelector("h1");
  if (!heading) return;

  const button = document.createElement("button");

  button.className = "primary-button";
  button.textContent = type === "video"
    ? "+ Adicionar vídeos"
    : "+ Adicionar músicas";

  button.style.margin = "15px 0 20px";

  button.addEventListener("click", () => {
    (type === "video" ? videoInput : audioInput).click();
  });

  heading.insertAdjacentElement("afterend", button);
}

addImportButton($("#videos"), "video");
addImportButton($("#musicas"), "audio");

// --------------------------------------------------
// PLAYER
// --------------------------------------------------

const player = document.createElement("div");

player.id = "mediaPlayer";

player.style.cssText = `
  display:none;
  position:fixed;
  inset:5% 5%;
  z-index:100;
  background:#091321;
  border:1px solid #294362;
  border-radius:16px;
  padding:20px;
  overflow:auto;
  box-shadow:0 20px 80px #000b;
`;

player.innerHTML = `
  <div style="display:flex;justify-content:space-between;gap:12px;align-items:center">
    <strong id="playerTitle">HUB PLAY</strong>
    <button id="closePlayer" class="primary-button">Fechar ✕</button>
  </div>
  <div id="playerScreen" style="margin-top:20px"></div>
`;

document.body.appendChild(player);

$("#closePlayer").addEventListener("click", () => {
  $("#playerScreen").innerHTML = "";
  player.style.display = "none";
  state.currentMedia = null;
});

async function playMedia(media) {
  try {
    $("#playerTitle").textContent = media.name;
    $("#playerScreen").innerHTML = "";

    let mediaUrl = media.url;

    if (media.driveId) {
      if (!accessToken) {
        alert("Conecte o Google Drive para reproduzir este arquivo.");
        return;
      }

      setStatus("Carregando mídia...");

      const response = await driveRequest(
        `https://www.googleapis.com/drive/v3/files/${media.driveId}?alt=media`
      );

      const blob = await response.blob();

      mediaUrl = URL.createObjectURL(blob);
      objectUrls.push(mediaUrl);
    }

    if (!mediaUrl) {
      throw new Error("Não foi possível localizar o arquivo.");
    }

    const element = document.createElement(
      media.type === "video" ? "video" : "audio"
    );

    element.src = mediaUrl;
    element.controls = true;
    element.autoplay = true;
    element.style.width = "100%";
    element.style.maxHeight = "65vh";

    $("#playerScreen").appendChild(element);

    player.style.display = "block";

    state.currentMedia = media;

    state.history = [
      {
        id: media.id,
        driveId: media.driveId || media.id,
        name: media.name,
        type: media.type
      },
      ...state.history.filter(item => item.id !== media.id)
    ].slice(0, 100);

    saveLocalData();
    renderHistory();

    if (connected) {
      await saveRemoteMetadata();
    }

    setStatus("Reproduzindo: " + media.name);

  } catch (error) {
    console.error(error);
    alert("Erro ao reproduzir: " + error.message);
  }
}

// --------------------------------------------------
// FAVORITOS
// --------------------------------------------------

async function toggleFavorite(media) {
  const id = media.driveId || media.id;

  const exists = state.favorites.some(item =>
    (item.driveId || item.id) === id
  );

  if (exists) {
    state.favorites = state.favorites.filter(item =>
      (item.driveId || item.id) !== id
    );
  } else {
    state.favorites.push({
      id,
      driveId: id,
      name: media.name,
      type: media.type
    });
  }

  saveLocalData();
  renderLibrary();
  renderFavorites();

  if (connected) {
    await saveRemoteMetadata();
  }
}

// --------------------------------------------------
// EXIBIR BIBLIOTECA
// --------------------------------------------------

function renderLibrary() {
  ["videos", "musicas"].forEach(type => {
    const section = $("#" + type);
    if (!section) return;

    const oldList = section.querySelector(".media-list");
    if (oldList) oldList.remove();

    const empty = section.querySelector(".empty-state");

    const items = state.library.filter(item =>
      type === "videos"
        ? item.type === "video"
        : item.type === "audio"
    );

    if (empty) {
      empty.style.display = items.length ? "none" : "block";
    }

    const list = document.createElement("div");

    list.className = "media-list";

    list.style.cssText =
      "display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:15px";

    items.forEach(media => {
      const card = document.createElement("div");
      card.className = "quick-card";

      const title = document.createElement("span");
      title.textContent = media.name;

      const play = document.createElement("button");
      play.className = "primary-button";
      play.textContent = "▶ Reproduzir";
      play.addEventListener("click", () => playMedia(media));

      const favorite = document.createElement("button");
      favorite.className = "primary-button";

      const isFavorite = state.favorites.some(item =>
        (item.driveId || item.id) === (media.driveId || media.id)
      );

      favorite.textContent = isFavorite
        ? "★ Remover favorito"
        : "☆ Favoritar";

      favorite.addEventListener("click", () => toggleFavorite(media));

      card.append(title, play, favorite);
      list.appendChild(card);
    });

    section.appendChild(list);
  });
}

// --------------------------------------------------
// FAVORITOS NA TELA
// --------------------------------------------------

function renderFavorites() {
  const section = $("#favoritos");
  if (!section) return;

  const empty = section.querySelector(".empty-state");

  let list = section.querySelector(".favorite-list");

  if (!list) {
    list = document.createElement("div");
    list.className = "favorite-list";
    section.appendChild(list);
  }

  list.innerHTML = "";

  if (!state.favorites.length) {
    if (empty) empty.style.display = "block";
    return;
  }

  if (empty) empty.style.display = "none";

  state.favorites.forEach(item => {
    const row = document.createElement("div");
    row.style.margin = "12px 0";

    const title = document.createElement("span");
    title.textContent = "⭐ " + item.name + " ";

    const play = document.createElement("button");
    play.className = "primary-button";
    play.textContent = "▶ Reproduzir";

    play.addEventListener("click", () => {
      const media = state.library.find(file =>
        file.id === item.id ||
        file.driveId === item.driveId
      );

      if (media) playMedia(media);
    });

    row.append(title, play);
    list.appendChild(row);
  });
}

// --------------------------------------------------
// HISTÓRICO
// --------------------------------------------------

function renderHistory() {
  const section = $("#historico");
  if (!section) return;

  const empty = section.querySelector(".empty-state");

  let list = section.querySelector(".history-list");

  if (!list) {
    list = document.createElement("div");
    list.className = "history-list";
    section.appendChild(list);
  }

  list.innerHTML = "";

  if (!state.history.length) {
    if (empty) empty.style.display = "block";
    return;
  }

  if (empty) empty.style.display = "none";

  state.history.forEach(item => {
    const row = document.createElement("p");
    row.textContent = "▶ " + item.name;
    list.appendChild(row);
  });
}

// --------------------------------------------------
// TELA DE DOWNLOADS
// --------------------------------------------------

function renderDownloads() {
  const section = $("#downloads");
  if (!section) return;

  const empty = section.querySelector(".empty-state");

  let list = section.querySelector(".download-list");

  if (!list) {
    list = document.createElement("div");
    list.className = "download-list";
    section.appendChild(list);
  }

  list.innerHTML = "";

  if (!state.library.length) {
    if (empty) empty.style.display = "block";
    return;
  }

  if (empty) empty.style.display = "none";

  state.library.forEach(item => {
    const row = document.createElement("p");
    row.textContent = "📁 " + item.name;
    list.appendChild(row);
  });
}

// --------------------------------------------------
// ANÁLISE DE LINKS
// --------------------------------------------------

$("#analyzeButton").addEventListener("click", () => {
  const url = $("#mediaUrl").value.trim();
  const preview = $("#preview");

  preview.innerHTML = "";

  if (!url) {
    preview.textContent = "Cole um link primeiro.";
    return;
  }

  let parsed;

  try {
    parsed = new URL(url);
  } catch {
    preview.textContent = "Endereço inválido.";
    return;
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    preview.textContent = "Tipo de endereço não permitido.";
    return;
  }

  const isDirectMedia =
    /\.(mp4|webm|ogg|mp3|wav|m4a|aac)(?:$|[?#])/i.test(parsed.pathname);

  const message = document.createElement("p");
  message.style.marginTop = "18px";

  if (isDirectMedia) {
    message.textContent =
      "Link de mídia direta identificado. Confira a prévia antes de continuar.";

    const button = document.createElement("button");
    button.className = "primary-button";
    button.textContent = "▶ Ver prévia";

    button.addEventListener("click", () => {
      const type = /\.(mp3|wav|m4a|aac|ogg)$/i.test(parsed.pathname)
        ? "audio"
        : "video";

      playMedia({
        id: crypto.randomUUID(),
        name: parsed.pathname.split("/").pop() || "Mídia online",
        type,
        url: parsed.href
      });
    });

    preview.append(message, button);

  } else {
    message.textContent =
      "Esse endereço não é um arquivo de mídia direto. " +
      "Para vídeos de plataformas como YouTube, TikTok e Instagram, " +
      "precisamos integrar formas de acesso e reprodução autorizadas " +
      "por cada plataforma. Não é possível baixar automaticamente qualquer link.";

    preview.appendChild(message);
  }
});

// --------------------------------------------------
// BUSCA
// --------------------------------------------------

$("#search").addEventListener("input", event => {
  const term = event.target.value.toLowerCase().trim();

  if (!term) return;

  const found = state.library.find(item =>
    item.name.toLowerCase().includes(term)
  );

  if (found) {
    navigate(found.type === "video" ? "videos" : "musicas");
  }
});

// --------------------------------------------------
// INICIALIZAÇÃO
// --------------------------------------------------

loadLocalData();
renderLibrary();
renderHistory();
renderFavorites();
renderDownloads();

console.log("HUB PLAY iniciado!");
