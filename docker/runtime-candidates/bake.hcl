variable "SYSTEM_PACKAGES_REFRESH" {
  default = formatdate("YYYY-MM-DD", timestamp())
}

target "base" {
  context = "."
  args = { SYSTEM_PACKAGES_REFRESH = SYSTEM_PACKAGES_REFRESH }
}

target "app-input" {
  inherits = ["base"]
  dockerfile = "Dockerfile"
  target = "app-build"
}

target "fuji-input" {
  inherits = ["base"]
  dockerfile = "Dockerfile.fuji"
}

target "app" {
  inherits = ["base"]
  dockerfile = "docker/runtime-candidates/app.Dockerfile"
  contexts = { app-input = "target:app-input" }
  tags = ["ernie-candidate-app:local"]
}

target "fuji" {
  inherits = ["base"]
  dockerfile = "docker/runtime-candidates/fuji.Dockerfile"
  contexts = { fuji-input = "target:fuji-input" }
  tags = ["ernie-candidate-fuji:local"]
}

target "nginx" {
  inherits = ["base"]
  dockerfile = "Dockerfile"
  target = "nginx"
  tags = ["ernie-candidate-nginx:local"]
}

group "default" {
  targets = ["app", "fuji", "nginx"]
}
