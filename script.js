
const $ = (selector) => document.querySelector(selector);

const state = {
  library: [],
  favorites: [],
  history: [],
  currentMedia: null
};

let objectUrls = [];

function saveData() {
  try {
    localStorage.setItem("hubPlayData", JSON.stringify({
      library: state.library.map(({ url, ...item }) => item),
      favorites: state.favorites,
      history: state.history
    }));
  } catch (error) {
    console.warn("Não foi possível salvar os dados.", error);
  }
}

function loadData() {
  try {
    const saved = JSON.parse(localStorage.getItem("hubPlayData") || "{}");
    state.favorites = saved.favorites || [];
    state.history = saved.history || [];
  } catch {
    console.warn("Não foi possível recuperar os dados.");
  }
}

// NAVEGAÇÃO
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

// ADICIONAR ARQUIVOS DO COMPUTADOR
function addFile(file) {
  if (!file) return;

  const isVideo = file.type.startsWith("video/");
  const isAudio = file.type.startsWith("audio/");

  if (!isVideo && !isAudio) {
    alert("Selecione um arquivo de vídeo ou áudio.");
    return;
  }

  const id = crypto.randomUUID();
  const url = URL.createObjectURL(file);

  objectUrls.push(url);

  const media = {
    id,
    name: file.name,
    type: isVideo ? "video" : "audio",
    url,
    date: new Date().toISOString(),
    file
  };

  state.library.push(media);
  saveData();
  renderLibrary();

  playMedia(media);
}

// CRIAR SELETORES DE ARQUIVOS
function createFileInput(type) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = type === "video" ? "video/*" : "audio/*";
  input.multiple = true;
  input.hidden = true;

  input.addEventListener("change", () => {
    Array.from(input.files).forEach(addFile);
    input.value = "";
  });

  document.body.appendChild(input);
  return input;
}

const videoInput = createFileInput("video");
const audioInput = createFileInput("audio");

// BOTÕES DE IMPORTAÇÃO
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

// PLAYER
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

function playMedia(media) {
  state.currentMedia = media;

  $("#playerTitle").textContent = media.name;
  $("#playerScreen").innerHTML = "";

  const element = document.createElement(
    media.type === "video" ? "video" : "audio"
  );

  element.src = media.url;
  element.controls = true;
  element.autoplay = true;
  element.style.width = "100%";
  element.style.maxHeight = "65vh";

  $("#playerScreen").appendChild(element);

  player.style.display = "block";

  state.history = [
    { id: media.id, name: media.name, type: media.type },
    ...state.history.filter(item => item.id !== media.id)
  ];

  saveData();
  renderHistory();
}

// EXIBIR BIBLIOTECA
function renderLibrary() {
  ["videos", "musicas"].forEach(type => {
    const section = $("#" + type);
    const oldList = section.querySelector(".media-list");

    if (oldList) oldList.remove();

    const list = document.createElement("div");
    list.className = "media-list";
    list.style.cssText =
      "display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:15px";

    const items = state.library.filter(item =>
      type === "videos" ? item.type === "video" : item.type === "audio"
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

      card.append(title, play);
      list.appendChild(card);
    });

    section.appendChild(list);
  });
}

// HISTÓRICO
function renderHistory() {
  const section = $("#historico");
  const empty = section.querySelector(".empty-state");

  if (!state.history.length) return;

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

// FAVORITOS
function renderFavorites() {
  const section = $("#favoritos");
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

// ANÁLISE DE LINKS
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
      "Esse endereço não é um arquivo de mídia direto. Para vídeos de plataformas como YouTube, TikTok e Instagram, precisamos integrar formas de acesso e reprodução autorizadas por cada plataforma. Não é possível baixar automaticamente qualquer link.";
    preview.appendChild(message);
  }
});

// BUSCA
$("#search").addEventListener("input", event => {
  const term = event.target.value.toLowerCase();

  if (!term) return;

  const found = state.library.filter(item =>
    item.name.toLowerCase().includes(term)
  );

  if (found.length) {
    navigate(found[0].type === "video" ? "videos" : "musicas");
  }
});

// INICIALIZAÇÃO
loadData();
renderLibrary();
renderHistory();
renderFavorites();

console.log("HUB PLAY iniciado!");
