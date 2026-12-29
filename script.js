
/* =====================================================
   HUB PLAY - SCRIPT COMPLETO
   Google Drive + Biblioteca + Player + Favoritos
   ===================================================== */

const GOOGLE_CLIENT_ID =
  "525655098434-dq3jtdk25qf991hoqj4jmuele6coeusp.apps.googleusercontent.com";

const DRIVE_SCOPE =
  "https://www.googleapis.com/auth/drive.file";

const $ = selector => document.querySelector(selector);

const state = {
  library: [],
  favorites: [],
  history: [],
  currentMedia: null,
  connected: false,
  folderId: null,
  metadataId: null
};

let accessToken = null;
let tokenClient = null;
let objectUrls = [];

/* =====================================================
   MENSAGENS
   ===================================================== */

function showMessage(message) {
  let box = $("#hubMessage");

  if (!box) {
    box = document.createElement("div");
    box.id = "hubMessage";
    box.style.cssText = `
      position:fixed;
      bottom:20px;
      right:20px;
      z-index:9999;
      background:#142D4E;
      color:white;
      padding:14px 20px;
      border-radius:10px;
      box-shadow:0 5px 20px #0008;
      max-width:320px;
    `;
    document.body.appendChild(box);
  }

  box.textContent = message;
  box.style.display = "block";

  clearTimeout(box.timer);
  box.timer = setTimeout(() => {
    box.style.display = "none";
  }, 5000);
}

/* =====================================================
   GOOGLE DRIVE
   ===================================================== */

async function driveRequest(url, options = {}) {
  if (!accessToken) {
    throw new Error("Conecte o Google Drive primeiro.");
  }

  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: "Bearer " + accessToken,
      ...(options.headers || {})
    }
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      "Erro no Google Drive: " +
      response.status + " " + errorText
    );
  }

  return response;
}

async function findDriveFolder() {
  const query = encodeURIComponent(
    "name='HUB PLAY' and mimeType='application/vnd.google-apps.folder' and trashed=false"
  );

  const response = await driveRequest(
    "https://www.googleapis.com/drive/v3/files?q=" +
    query +
    "&fields=files(id,name)"
  );

  const data = await response.json();

  if (data.files && data.files.length) {
    return data.files[0].id;
  }

  const createResponse = await driveRequest(
    "https://www.googleapis.com/drive/v3/files",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        name: "HUB PLAY",
        mimeType: "application/vnd.google-apps.folder"
      })
    }
  );

  const folder = await createResponse.json();
  return folder.id;
}

async function findMetadataFile() {
  const query = encodeURIComponent(
    "name='hub-play-data.json' and '" +
    state.folderId +
    "' in parents and trashed=false"
  );

  const response = await driveRequest(
    "https://www.googleapis.com/drive/v3/files?q=" +
    query +
    "&fields=files(id,name)"
  );

  const data = await response.json();

  return data.files && data.files.length
    ? data.files[0].id
    : null;
}

/* =====================================================
   ENVIO RESUMÍVEL DE ARQUIVOS
   ===================================================== */

async function uploadFileToDrive(file) {
  if (!accessToken || !state.folderId) {
    throw new Error("Conecte o Google Drive antes de enviar.");
  }

  const mimeType = file.type || "application/octet-stream";

  const metadata = {
    name: file.name,
    mimeType: mimeType,
    parents: [state.folderId]
  };

  // Inicia o envio e recebe o endereço no cabeçalho Location.
  const startResponse = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,createdTime",
    {
      method: "POST",
      headers: {
        Authorization: "Bearer " + accessToken,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": mimeType,
        "X-Upload-Content-Length": String(file.size)
      },
      body: JSON.stringify(metadata)
    }
  );

  if (!startResponse.ok) {
    throw new Error("Não foi possível iniciar o envio.");
  }

  const uploadUrl = startResponse.headers.get("Location");

  if (!uploadUrl) {
    throw new Error("O Google não retornou o endereço de envio.");
  }

  const uploadResponse = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": mimeType
    },
    body: file
  });

  if (!uploadResponse.ok) {
    throw new Error("Falha ao enviar " + file.name);
  }

  return await uploadResponse.json();
}

/* =====================================================
   LISTAR ARQUIVOS DO DRIVE
   ===================================================== */

async function listDriveFiles() {
  const query = encodeURIComponent(
    "'" + state.folderId + "' in parents and trashed=false"
  );

  let pageToken = "";
  const files = [];

  do {
    let url =
      "https://www.googleapis.com/drive/v3/files?q=" +
      query +
      "&pageSize=100" +
      "&fields=nextPageToken,files(id,name,mimeType,size,createdTime)";

    if (pageToken) {
      url += "&pageToken=" + encodeURIComponent(pageToken);
    }

    const response = await driveRequest(url);
    const data = await response.json();

    files.push(...(data.files || []));
    pageToken = data.nextPageToken || "";

  } while (pageToken);

  return files.filter(file =>
    file.mimeType.startsWith("video/") ||
    file.mimeType.startsWith("audio/")
  );
}

async function loadDriveLibrary() {
  const files = await listDriveFiles();

  state.library = files.map(file => ({
    id: file.id,
    driveId: file.id,
    name: file.name,
    type: file.mimeType.startsWith("video/")
      ? "video"
      : "audio",
    mimeType: file.mimeType,
    size: Number(file.size || 0),
    date: file.createdTime,
    remote: true
  }));

  renderLibrary();
}

/* =====================================================
   BAIXAR ARQUIVO DO DRIVE PARA REPRODUÇÃO
   ===================================================== */

async function getDriveMediaUrl(media) {
  const response = await driveRequest(
    "https://www.googleapis.com/drive/v3/files/" +
    encodeURIComponent(media.driveId) +
    "?alt=media"
  );

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);

  objectUrls.push(url);

  return url;
}

/* =====================================================
   FAVORITOS E HISTÓRICO NA NUVEM
   ===================================================== */

async function saveCloudData() {
  if (!accessToken || !state.folderId) return;

  const content = JSON.stringify({
    favorites: state.favorites,
    history: state.history
  });

  const metadata = {
    name: "hub-play-data.json",
    mimeType: "application/json",
    parents: [state.folderId]
  };

  const boundary = "hubplayboundary";

  const body =
    "--" + boundary + "\r\n" +
    "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
    JSON.stringify(metadata) + "\r\n" +
    "--" + boundary + "\r\n" +
    "Content-Type: application/json\r\n\r\n" +
    content + "\r\n" +
    "--" + boundary + "--";

  const url = state.metadataId
    ? "https://www.googleapis.com/upload/drive/v3/files/" +
      state.metadataId + "?uploadType=multipart"
    : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart";

  const response = await driveRequest(url, {
    method: state.metadataId ? "PATCH" : "POST",
    headers: {
      "Content-Type": "multipart/related; boundary=" + boundary
    },
    body
  });

  const result = await response.json();

  state.metadataId = result.id;
}

async function loadCloudData() {
  state.metadataId = await findMetadataFile();

  if (!state.metadataId) return;

  const response = await driveRequest(
    "https://www.googleapis.com/drive/v3/files/" +
    state.metadataId +
    "?alt=media"
  );

  const data = await response.json();

  state.favorites = data.favorites || [];
  state.history = data.history || [];

  renderHistory();
  renderFavorites();
}

/* =====================================================
   CONEXÃO GOOGLE
   ===================================================== */

function createConnectionButton() {
  let area = $("#driveConnection");

  if (!area) {
    area = document.createElement("div");
    area.id = "driveConnection";
    area.style.cssText = `
      margin:20px 0;
      padding:16px;
      background:#121e32;
      border:1px solid #294362;
      border-radius:12px;
      color:white;
    `;

    const settings = $("#configuracoes");

    if (settings) {
      settings.appendChild(area);
    } else {
      document.body.appendChild(area);
    }
  }

  area.innerHTML = `
    <h3>☁️ Sincronização Google Drive</h3>
    <p id="driveStatus">
      Google Drive não conectado.
    </p>
    <button id="connectDriveButton" class="primary-button">
      Conectar Google Drive
    </button>
  `;

  $("#connectDriveButton").addEventListener(
    "click",
    connectGoogleDrive
  );
}

function connectGoogleDrive() {
  if (!window.google || !google.accounts || !google.accounts.oauth2) {
    showMessage("Aguarde o carregamento do Google e tente novamente.");
    return;
  }

  if (!tokenClient) {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: DRIVE_SCOPE,

      callback: async response => {
        if (response.error) {
          showMessage("Não foi possível conectar ao Google Drive.");
          return;
        }

        accessToken = response.access_token;

        try {
          state.folderId = await findDriveFolder();

          state.connected = true;

          $("#driveStatus").textContent =
            "Google Drive conectado!";

          $("#connectDriveButton").textContent =
            "Atualizar conexão";

          await loadCloudData();
          await loadDriveLibrary();

          showMessage("HUB PLAY sincronizado com o Google Drive!");

        } catch (error) {
          console.error(error);
          showMessage(error.message);
        }
      }
    });
  }

  tokenClient.requestAccessToken({
    prompt: "consent"
  });
}

/* =====================================================
   SALVAR LOCALMENTE
   ===================================================== */

function saveData() {
  try {
    localStorage.setItem(
      "hubPlayData",
      JSON.stringify({
        favorites: state.favorites,
        history: state.history
      })
    );
  } catch (error) {
    console.warn("Erro ao salvar dados locais.", error);
  }
}

function loadData() {
  try {
    const saved = JSON.parse(
      localStorage.getItem("hubPlayData") || "{}"
    );

    state.favorites = saved.favorites || [];
    state.history = saved.history || [];

  } catch (error) {
    console.warn("Não foi possível recuperar os dados.");
  }
}

/* =====================================================
   NAVEGAÇÃO
   ===================================================== */

function navigate(page) {
  document.querySelectorAll(".page").forEach(section => {
    section.classList.toggle(
      "active",
      section.id === page
    );
  });

  document.querySelectorAll(".nav-item").forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.page === page
    );
  });

  window.scrollTo({
    top: 0,
    behavior: "smooth"
  });
}

document.querySelectorAll("[data-page]").forEach(button => {
  button.addEventListener("click", () => {
    navigate(button.dataset.page);
  });
});

document.querySelectorAll("[data-go]").forEach(button => {
  button.addEventListener("click", () => {
    navigate(button.dataset.go);
  });
});

/* =====================================================
   ADICIONAR ARQUIVOS
   ===================================================== */

async function addFile(file) {
  if (!file) return;

  const isVideo = file.type.startsWith("video/");
  const isAudio = file.type.startsWith("audio/");

  if (!isVideo && !isAudio) {
    showMessage("Selecione um vídeo ou áudio.");
    return;
  }

  if (!state.connected) {
    showMessage("Conecte o Google Drive antes de adicionar arquivos.");
    return;
  }

  showMessage("Enviando " + file.name + " para o Google Drive...");

  try {
    const uploaded = await uploadFileToDrive(file);

    const media = {
      id: uploaded.id,
      driveId: uploaded.id,
      name: uploaded.name,
      type: isVideo ? "video" : "audio",
      mimeType: file.type,
      size: file.size,
      date: uploaded.createdTime || new Date().toISOString(),
      remote: true
    };

    state.library.push(media);

    renderLibrary();

    showMessage("Arquivo enviado ao Google Drive!");

    await saveCloudData();

    await playMedia(media);

  } catch (error) {
    console.error(error);
    showMessage(error.message);
  }
}

/* =====================================================
   SELETORES DE ARQUIVOS
   ===================================================== */

function createFileInput(type) {
  const input = document.createElement("input");

  input.type = "file";
  input.accept = type === "video" ? "video/*" : "audio/*";
  input.multiple = true;
  input.hidden = true;

  input.addEventListener("change", async () => {
    const files = Array.from(input.files);

    for (const file of files) {
      await addFile(file);
    }

    input.value = "";
  });

  document.body.appendChild(input);

  return input;
}

const videoInput = createFileInput("video");
const audioInput = createFileInput("audio");

/* =====================================================
   BOTÕES DE IMPORTAÇÃO
   ===================================================== */

function addImportButton(section, type) {
  if (!section) return;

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

/* =====================================================
   PLAYER
   ===================================================== */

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
});

async function playMedia(media) {
  try {
    state.currentMedia = media;

    $("#playerTitle").textContent = media.name;
    $("#playerScreen").innerHTML = "";

    let mediaUrl = media.url;

    if (media.remote && media.driveId) {
      mediaUrl = await getDriveMediaUrl(media);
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

    state.history = [
      {
        id: media.id,
        name: media.name,
        type: media.type
      },
      ...state.history.filter(item => item.id !== media.id)
    ];

    saveData();
    renderHistory();

    if (state.connected) {
      saveCloudData().catch(console.error);
    }

  } catch (error) {
    console.error(error);
    showMessage("Não foi possível reproduzir este arquivo.");
  }
}

/* =====================================================
   EXIBIR BIBLIOTECA
   ===================================================== */

function renderLibrary() {
  ["videos", "musicas"].forEach(type => {
    const section = $("#" + type);

    if (!section) return;

    const oldList = section.querySelector(".media-list");

    if (oldList) oldList.remove();

    const list = document.createElement("div");

    list.className = "media-list";

    list.style.cssText =
      "display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:15px";

    const items = state.library.filter(item =>
      type === "videos"
        ? item.type === "video"
        : item.type === "audio"
    );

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
      favorite.textContent = state.favorites.some(
        item => item.id === media.id
      ) ? "★ Favorito" : "☆ Favoritar";

      favorite.style.marginLeft = "5px";

      favorite.addEventListener("click", () => {
        toggleFavorite(media);
      });

      card.append(title, play, favorite);
      list.appendChild(card);
    });

    section.appendChild(list);
  });
}

/* =====================================================
   FAVORITOS
   ===================================================== */

function toggleFavorite(media) {
  const exists = state.favorites.some(
    item => item.id === media.id
  );

  if (exists) {
    state.favorites = state.favorites.filter(
      item => item.id !== media.id
    );
  } else {
    state.favorites.push({
      id: media.id,
      name: media.name,
      type: media.type
    });
  }

  saveData();
  renderFavorites();
  renderLibrary();

  if (state.connected) {
    saveCloudData().catch(console.error);
  }
}

function renderFavorites() {
  const section = $("#favoritos");

  if (!section) return;

  const empty = section.querySelector(".empty-state");

  if (!state.favorites.length) {
    if (empty) empty.style.display = "block";
    return;
  }

  if (empty) empty.style.display = "none";

  let list = section.querySelector(".favorite-list");

  if (!list) {
    list = document.createElement("div");
    list.className = "favorite-list";
    section.appendChild(list);
  }

  list.innerHTML = "";

  state.favorites.forEach(item => {
    const row = document.createElement("p");
    row.textContent = "⭐ " + item.name;
    list.appendChild(row);
  });
}

/* =====================================================
   HISTÓRICO
   ===================================================== */

function renderHistory() {
  const section = $("#historico");

  if (!section) return;

  const empty = section.querySelector(".empty-state");

  if (!state.history.length) {
    if (empty) empty.style.display = "block";
    return;
  }

  if (empty) empty.style.display = "none";

  let list = section.querySelector(".history-list");

  if (!list) {
    list = document.createElement("div");
    list.className = "history-list";
    section.appendChild(list);
  }

  list.innerHTML = "";

  state.history.forEach(item => {
    const row = document.createElement("p");
    row.textContent = "▶ " + item.name;
    list.appendChild(row);
  });
}

/* =====================================================
   ANÁLISE DE LINKS
   ===================================================== */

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
    /\.(mp4|webm|ogg|mp3|wav|m4a|aac)(?:$|[?#])/i.test(
      parsed.pathname
    );

  const message = document.createElement("p");

  message.style.marginTop = "18px";

  if (isDirectMedia) {
    message.textContent =
      "Link de mídia direta identificado. Confira a prévia antes de continuar.";

    const button = document.createElement("button");

    button.className = "primary-button";
    button.textContent = "▶ Ver prévia";

    button.addEventListener("click", () => {
      const type = /\.(mp3|wav|m4a|aac|ogg)$/i.test(
        parsed.pathname
      ) ? "audio" : "video";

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
      "Esse endereço não é um arquivo de mídia direta. Para vídeos de plataformas como YouTube, TikTok e Instagram, precisamos integrar formas de acesso e reprodução autorizadas por cada plataforma. Não é possível baixar automaticamente qualquer link.";

    preview.appendChild(message);
  }
});

/* =====================================================
   BUSCA
   ===================================================== */

const searchInput = $("#search");

if (searchInput) {
  searchInput.addEventListener("input", event => {
    const term = event.target.value.toLowerCase();

    if (!term) return;

    const found = state.library.filter(item =>
      item.name.toLowerCase().includes(term)
    );

    if (found.length) {
      navigate(
        found[0].type === "video" ? "videos" : "musicas"
      );
    }
  });
}

/* =====================================================
   INICIALIZAÇÃO
   ===================================================== */

loadData();

createConnectionButton();

renderLibrary();
renderHistory();
renderFavorites();

console.log("HUB PLAY iniciado!");
